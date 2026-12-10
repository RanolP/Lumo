import type { CapabilityInstance, Loc, Type, WithCapability, WithHandler } from "#src/syntax.ts";
import type { Checker, Elaborated } from "#src/typing/elaboration.ts";
import type { TypedWithCapability, TypedWithHandler } from "#src/typing/typed.ts";
import { allocators, combineDemands, effectEvidence, requireEffects, resolve } from "#src/effects/demand.ts";
import { capabilityKey, instanceFills } from "#src/types/equivalence.ts";
import { element, fail } from "#src/diagnostic.ts";
import { handlerType, requireSharedResult } from "#src/typing/with-scope.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { HandlerType } from "#src/typing/with-scope.ts";
import { describeCapability } from "#src/types/describe.ts";
import { requireWholeDestructuring } from "#src/typing/with-destructuring.ts";

// A handler entry and its position among the with's entries.
interface Placed { readonly entry: WithHandler; readonly position: number }
// The capability variables a with binds, each to a cap instance its handler implements.
interface Bound {
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInstance>>;
  readonly bindings: readonly TypedWithCapability[];
}

// The evidence of each instance this with installs, by the position its handler type lists it at. The entry's position in
// The with keeps apart entries at one source location, as a lowering writes the impls one call needs.
const installedEvidence = ({ entry, position }: Readonly<Placed>, handler: HandlerType): readonly string[] => handler.capabilities.map((instance, index) => `w${entry.loc.line}:${entry.loc.column}.${position}#${index}`);

// A requirement of the handler is filled from the name it carries: a clause's `{l: Log}` from the variable `l` in scope at the destructuring, an unnamed `{Log}` from the name `Log` that an enclosing requirement bound.
const requiredEvidence = (handler: HandlerType, visible: CheckContext, loc: Loc): readonly string[] => handler.effects.flatMap((effect) => {
  if (effect.name === undefined) {return effectEvidence(visible, [effect]).map(({ evidence }) => evidence);}
  const variable = visible.capabilities.get(effect.name);
  if (variable === undefined) {fail(loc, `capability '${effect.name}' required by the handler is not available`);}
  if (!instanceFills(visible.aliases, variable, effect)) {fail(loc, `capability '${effect.name}' is ${describeCapability(variable)}, the handler requires ${describeCapability(effect)}`);}
  return [resolve(visible, effect.name)];
});

const bindCapabilities = (bindings: readonly WithCapability[], handler: HandlerType, scene: { readonly context: CheckContext; readonly installed: readonly string[]; readonly declared: Checker["environment"]["capabilities"] }): Bound => {
  const { context } = scene;
  requireWholeDestructuring(bindings, handler, scene);
  const capabilities = new Map(context.capabilities);
  const implemented = handler.capabilities.map((instance) => capabilityKey(context.aliases, instance));
  const typed = bindings.map((binding): TypedWithCapability => {
    const position = implemented.indexOf(capabilityKey(context.aliases, binding));
    if (position === -1 || !instanceFills(context.aliases, element(handler.capabilities, position, binding.loc), binding)) {fail(binding.loc, `handler does not implement capability '${describeCapability(binding)}'`);}
    if (capabilities.has(binding.name)) {fail(binding.loc, `duplicate capability variable '${binding.name}'`);}
    capabilities.set(binding.name, { ...binding, handlerCaptures: [...handler.captures, ...allocators(handler.effects)] });
    return { ...binding, evidence: scene.installed[position] };
  });
  return { capabilities, bindings: typed };
};

// The body reaches each handled instance only by the variable name that binds it, and resolves that name to the evidence this with installs.
const handledContext = (context: CheckContext, scene: { readonly bound: Bound; readonly installed: readonly string[] }): CheckContext => ({
  ...context,
  capabilities: scene.bound.capabilities,
  abortTargets: new Map([...context.abortTargets, ...scene.bound.bindings.map(({ name }): [string, number] => [name, context.boundaries.length])]),
  evidence: new Map([...context.evidence, ...scene.bound.bindings.map(({ name, evidence }): [string, string] => [name, evidence])]),
});

// The handlers install in written order, each seeing the caps of the ones before it; they all share one result type.
interface Installed {
  readonly context: CheckContext;
  readonly entries: readonly TypedWithHandler[];
  readonly result: Type | undefined;
  readonly demand: EffectDemand;
}

interface InstalledHandler { readonly entry: TypedWithHandler; readonly handler: HandlerType; readonly context: CheckContext }

// A handler expression is checked where only the handlers written before it are installed (spec :300).
const installHandler = (placed: Readonly<Placed>, context: CheckContext, checker: Checker): Elaborated<InstalledHandler> => {
  const { entry } = placed;
  const handlerTerm = checker.comput(entry.handler, { context, hint: undefined, tail: false });
  const handler = handlerType(handlerTerm.term.type, { context, environment: checker.environment }, entry.handler.loc);
  const owed = requireEffects(handler.effects, context, entry.handler.loc);
  const installed = installedEvidence(placed, handler);
  const bound = bindCapabilities(entry.bindings, handler, { context, installed, declared: checker.environment.capabilities });
  const typed: TypedWithHandler = { ...entry, bindings: bound.bindings, instances: installed, required: requiredEvidence(handler, context, entry.handler.loc), handler: handlerTerm.term };
  return { term: { entry: typed, handler, context: handledContext(context, { bound, installed }) }, demand: combineDemands([handlerTerm.demand, owed]) };
};

const installHandlers = (entries: readonly WithHandler[], context: CheckContext, checker: Checker): Installed => {
  const installs: Elaborated<InstalledHandler>[] = [];
  let current = context;
  for (const [position, entry] of entries.entries()) {
    const installed = installHandler({ entry, position }, current, checker);
    requireSharedResult(installs[0]?.term.handler, installed.term.handler, { aliases: checker.environment.aliases, loc: entry.loc });
    current = installed.term.context;
    installs.push(installed);
  }
  return { context: current, entries: installs.map(({ term }) => term.entry), result: installs[0]?.term.handler.result, demand: combineDemands(installs.map(({ demand }) => demand)) };
};

export { installHandlers };

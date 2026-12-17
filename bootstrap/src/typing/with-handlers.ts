import type { Checker, Elaborated } from "#src/typing/elaboration.ts";
import type { Type, WithHandler } from "#src/syntax.ts";
import { bindCapabilities, handledContext } from "#src/typing/with-destructuring.ts";
import { combineDemands, requireEffects, requiredEvidence } from "#src/effects/demand.ts";
import { handlerType, requireSharedResult } from "#src/typing/with-scope.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { HandlerType } from "#src/typing/with-scope.ts";
import type { Installation } from "#src/effects/evidence.ts";
import type { TypedWithHandler } from "#src/typing/typed.ts";
import { notTail } from "#src/typing/elaboration.ts";

// A handler entry and its position among the with's entries.
interface Placed { readonly entry: WithHandler; readonly position: number }

// Each instance this with installs, by the position its handler type lists it at. The entry's position in the with keeps
// Apart entries at one source location, as a lowering writes the impls one call needs.
const installations = ({ entry, position }: Readonly<Placed>, handler: HandlerType): readonly Installation[] => handler.capabilities.map((_instance, index) => ({ site: entry.loc, entry: position, index }));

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
  const handlerTerm = checker.comput(entry.handler, { context, hint: undefined, tail: notTail });
  const handler = handlerType(handlerTerm.term.type, { context, environment: checker.environment }, entry.handler.loc);
  const owed = requireEffects(handler.effects, context, entry.handler.loc);
  const installed = installations(placed, handler);
  const bound = bindCapabilities(entry.bindings, handler, { context, installed, declared: checker.environment.capabilities });
  const typed: TypedWithHandler = { ...entry, bindings: bound.bindings, instances: installed, required: requiredEvidence(handler.effects, context, entry.handler.loc), handler: handlerTerm.term };
  return { term: { entry: typed, handler, context: handledContext(context, { bound }) }, demand: combineDemands([handlerTerm.demand, owed]) };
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

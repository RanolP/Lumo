import type { CapabilityInstance, Comput, Loc, Type, WithCapability, WithHandler } from "#src/syntax.ts";
import { abortsOf, assignable } from "#src/types/equivalence.ts";
import { capabilityAborts, requireAbortPath } from "#src/typing/clause.ts";
import { capabilityKey, inCapabilityOrder, normalize } from "#src/types/normalize.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { Checker } from "#src/typing/elaboration.ts";
import { describe } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { siblingRequirements } from "#src/typing/sibling-requirements.ts";

type HandlerType = Extract<Type, { readonly kind: "handler" }>;

// The bindings of one block are mutually recursive: a written handler's bound caps are visible to every handler of the block, by the evidence its own type lists them at.
interface Declared { readonly binding: WithCapability; readonly key: string; readonly id: string }

// The handler type with its caps in the order the handler value's bundles have, which its written type does not decide.
const handlerType = (type: Type, scene: { readonly context: CheckContext; readonly environment: Checker["environment"] }, loc: Loc): HandlerType => {
  const { context, environment } = scene;
  const normalized = normalize(context.aliases, type);
  if (normalized.kind !== "handler") {fail(loc, "with requires a handler");}
  if (abortsOf(context.aliases, normalized, (capture) => context.clauses.includes(capture) || capabilityAborts(environment, context.capabilities.get(capture)?.capability))) {requireAbortPath(context, normalized.captures, { loc, action: "installs a handler that may abort" });}
  return { ...normalized, capabilities: inCapabilityOrder(normalized.capabilities) };
};

// The instances a handler expression implements, in bundle order: a written handler by what it lists, any other expression by its type.
const implementedInstances = (entry: WithHandler, context: CheckContext, checker: Checker): readonly CapabilityInstance[] => {
  if (entry.handler.kind === "handler") {return inCapabilityOrder(entry.handler.capabilities);}
  return handlerType(checker.comput(entry.handler, { context, hint: undefined, tail: false }).term.type, { context, environment: checker.environment }, entry.handler.loc).capabilities;
};

const declaring = (context: CheckContext, declared: readonly Declared[]): CheckContext => ({
  ...context,
  abortTargets: new Map([...declared.map(({ binding }): [string, number] => [binding.name, context.boundaries.length]), ...context.abortTargets]),
  capabilities: new Map([...declared.map(({ binding }: Declared): [string, CapabilityInstance] => [binding.name, binding]), ...context.capabilities]),
  evidence: new Map([...declared.map(({ binding, id }: Declared): [string, string] => [binding.name, id]), ...context.evidence]),
});

const declaredBy = (entry: WithHandler, context: CheckContext, checker: Checker): readonly Declared[] => {
  const keys = implementedInstances(entry, context, checker).map((instance) => capabilityKey(context.aliases, instance));
  return entry.bindings.flatMap((binding) => {
    const position = keys.indexOf(capabilityKey(context.aliases, binding));
    return position === -1 ? [] : [{ binding, key: keys[position], id: `w${entry.loc.line}:${entry.loc.column}#${position}` }];
  });
};

// An expression that is not a written handler is typed to learn its caps, where the entries before it are already declared.
const predeclared = (entries: readonly WithHandler[], context: CheckContext, checker: Checker): CheckContext => {
  const declared: Declared[] = [];
  for (const entry of entries) {declared.push(...declaredBy(entry, declaring(context, declared), checker));}
  return declaring(context, declared);
};

// What the block's handlers have installed so far, with everything the whole block declares beneath it.
const layered = (current: CheckContext, everyone: CheckContext): CheckContext => ({
  ...current,
  abortTargets: new Map([...everyone.abortTargets, ...current.abortTargets]),
  capabilities: new Map([...everyone.capabilities, ...current.capabilities]),
  effects: new Map([...everyone.effects, ...current.effects]),
  evidence: new Map([...everyone.evidence, ...current.evidence]),
});

// The caps the block declares that no handler installed so far binds.
const pendingIn = (visible: CheckContext, installed: CheckContext): Readonly<ReadonlyMap<string, CapabilityInstance>> => new Map([...visible.capabilities].filter(([name]: readonly [string, CapabilityInstance]) => !installed.capabilities.has(name)));

// The handler expression with the caps of the block's later handlers its clauses name taken as requirements.
const withSiblings = (entry: WithHandler, scene: { readonly visible: CheckContext; readonly installed: CheckContext }): Comput => siblingRequirements(entry.handler, pendingIn(scene.visible, scene.installed));

const requireSharedResult = (first: HandlerType | undefined, found: HandlerType, scene: { readonly aliases: CheckContext["aliases"]; readonly loc: Loc }): void => {
  if (first === undefined) {return;}
  if (!assignable(scene.aliases, found.result, first.result) || !assignable(scene.aliases, first.result, found.result)) {
    fail(scene.loc, `handlers of one with block must share a result type, found ${describe(found.result)} after ${describe(first.result)}`);
  }
};

export type { HandlerType };
export { handlerType, layered, predeclared, requireSharedResult, withSiblings };

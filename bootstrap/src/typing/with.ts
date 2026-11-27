import type { CapabilityInstance, CapabilityReference, Type, WithCapability } from "#src/syntax.ts";
import { capabilityKey, normalize } from "#src/types/normalize.ts";
import { combineDemands, requireEffects } from "#src/effects/demand.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { ComputRule } from "#src/typing/elaboration.ts";
import type { TypedWithCapability } from "#src/typing/typed.ts";
import { capabilityEffect } from "#src/effects/reference.ts";
import { checked } from "#src/typing/elaboration.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { neverReturn } from "#src/typing/context.ts";

type HandlerType = Extract<Type, { readonly kind: "handler" }>;

// The capability variables a with binds, each to a cap instance its handler implements.
interface Bound {
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInstance>>;
  readonly bindings: readonly TypedWithCapability[];
}

const bindCapabilities = (bindings: readonly WithCapability[], handler: HandlerType, context: CheckContext): Bound => {
  const capabilities = new Map(context.capabilities);
  const implemented = new Set(handler.capabilities.map((instance) => capabilityKey(context.aliases, instance)));
  const typed = bindings.map((binding): TypedWithCapability => {
    const slot = capabilityKey(context.aliases, binding);
    if (!implemented.has(slot)) {fail(binding.loc, `handler does not implement capability '${describeCapability(binding)}'`);}
    if (capabilities.has(binding.name)) {fail(binding.loc, `duplicate capability variable '${binding.name}'`);}
    capabilities.set(binding.name, binding);
    return { ...binding, slot };
  });
  return { capabilities, bindings: typed };
};

const handledContext = (context: CheckContext, handler: HandlerType, bound: Bound): CheckContext => {
  const handled = new Map(handler.capabilities.map((instance): [string, CapabilityReference] => [capabilityKey(context.aliases, instance), capabilityEffect(instance)]));
  return {
    ...context,
    effects: new Map([...context.effects, ...handled]),
    handledEffects: new Set([...context.handledEffects, ...handled.keys()]),
    capabilities: bound.capabilities,
  };
};

// Inside the body the handled capabilities join the effect set, and using them adds nothing to an enclosing thunk's inferred effects.
const elaborateWith: ComputRule<"with"> = (expression) => ({ context, tail }, checker) => {
  const handlerTerm = checker.comput(expression.handler, { context, hint: undefined, tail: false });
  const handler = normalize(checker.environment.aliases, handlerTerm.term.type);
  if (handler.kind !== "handler") {fail(expression.handler.loc, "with requires a handler");}
  const owed = requireEffects(handler.effects, context, expression.handler.loc);
  const bound = bindCapabilities(expression.bindings, handler, context);
  const inner = handledContext(context, handler, bound);
  const result: Type = { kind: "return", value: handler.result, loc: expression.loc };
  const body = checker.comput(expression.body, { context: inner, hint: result, tail });
  return { term: { ...expression, bindings: bound.bindings, handler: handlerTerm.term, body: checked(checker.environment, body.term, result), type: result }, demand: combineDemands([handlerTerm.demand, owed, body.demand]) };
};

const elaborateAbort: ComputRule<"abort"> = (expression) => ({ context }, checker) => {
  const target = context.aborts.at(-1);
  if (target === undefined) {fail(expression.loc, "abort is only allowed directly in a handler clause");}
  const value = checker.value(expression.value, { context, hint: target });
  return { term: { ...expression, value: checked(checker.environment, value.term, target), type: neverReturn(expression.loc) }, demand: value.demand };
};

export { elaborateAbort, elaborateWith };

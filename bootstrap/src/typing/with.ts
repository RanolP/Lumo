import type { Type, WithCapability } from "#src/syntax.ts";
import { combineDemands, requireEffects } from "#src/effects/demand.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { ComputRule } from "#src/typing/elaboration.ts";
import { checked } from "#src/typing/elaboration.ts";
import { fail } from "#src/diagnostic.ts";
import { neverType } from "#src/typing/context.ts";
import { normalize } from "#src/types/normalize.ts";

type HandlerType = Extract<Type, { readonly kind: "handler" }>;

// Binds each capability variable of a with to a capability its handler implements.
const bindCapabilities = (bindings: readonly WithCapability[], handler: HandlerType, context: CheckContext): Readonly<ReadonlyMap<string, string>> => {
  const capabilities = new Map(context.capabilities);
  for (const binding of bindings) {
    if (!handler.capabilities.includes(binding.capability)) {fail(binding.loc, `handler does not implement capability '${binding.capability}'`);}
    if (capabilities.has(binding.name)) {fail(binding.loc, `duplicate capability variable '${binding.name}'`);}
    capabilities.set(binding.name, binding.capability);
  }
  return capabilities;
};

// Inside the body the handled capabilities join the effect set, and using them adds nothing to an enclosing thunk's inferred effects.
const elaborateWith: ComputRule<"with"> = (expression) => ({ context, tail }, checker) => {
  const handlerTerm = checker.comput(expression.handler, { context, hint: undefined, tail: false });
  const handler = normalize(checker.environment.aliases, handlerTerm.term.type);
  if (handler.kind !== "handler") {fail(expression.handler.loc, "with requires a handler");}
  const owed = requireEffects(handler.effects, context, expression.handler.loc);
  const inner: CheckContext = {
    ...context,
    effects: new Set([...context.effects, ...handler.capabilities]),
    handledEffects: new Set([...context.handledEffects, ...handler.capabilities]),
    capabilities: bindCapabilities(expression.bindings, handler, context),
  };
  const result: Type = { kind: "return", value: handler.result, loc: expression.loc };
  const body = checker.comput(expression.body, { context: inner, hint: result, tail });
  return { term: { ...expression, handler: handlerTerm.term, body: checked(checker.environment, body.term, result), type: result }, demand: combineDemands([handlerTerm.demand, owed, body.demand]) };
};

const elaborateAbort: ComputRule<"abort"> = (expression) => ({ context }, checker) => {
  const target = context.aborts.at(-1);
  if (target === undefined) {fail(expression.loc, "abort is only allowed directly in a handler clause");}
  const value = checker.value(expression.value, { context, hint: target });
  return { term: { ...expression, value: checked(checker.environment, value.term, target), type: neverType(expression.loc) }, demand: value.demand };
};

export { elaborateAbort, elaborateWith };

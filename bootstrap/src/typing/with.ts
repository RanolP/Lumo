import type { ComputRule, Tail } from "#src/typing/elaboration.ts";
import type { Type, WithEntry } from "#src/syntax.ts";
import type { TypedWithEntry, TypedWithHandler, TypedWithJoin } from "#src/typing/typed.ts";
import { handlersOf, joinsOf } from "#src/with-entries.ts";
import { requireAbortPath, requireOutOfScope } from "#src/typing/clause.ts";
import { checked } from "#src/typing/elaboration.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { elaborateJoins } from "#src/typing/joins.ts";
import { fail } from "#src/diagnostic.ts";
import { installHandlers } from "#src/typing/with-handlers.ts";
import { neverReturn } from "#src/typing/context.ts";

// The entries keep their written order.
const inWrittenOrder = (entries: readonly WithEntry[], typed: { readonly handlers: readonly TypedWithHandler[]; readonly joins: readonly TypedWithJoin[] }): TypedWithEntry[] => {
  const handlers = [...typed.handlers];
  const joins = [...typed.joins];
  return entries.map((entry) => {
    const next = entry.kind === "handlerEntry" ? handlers.shift() : joins.shift();
    if (next === undefined) {throw new Error(`internal error: untyped with entry at ${entry.loc.line}:${entry.loc.column}`);}
    return next;
  });
};

// Inside the body the handled capabilities join the effect set, and using them adds nothing to an enclosing thunk's inferred effects.
const elaborateWith: ComputRule<"with"> = (expression) => ({ context, hint, tail }, checker) => {
  const installed = installHandlers(handlersOf(expression.entries), context, checker);
  const handled: Type | undefined = installed.result === undefined ? hint : { kind: "return", value: installed.result, loc: expression.loc };
  const inner: Tail = new Set([...tail, ...joinsOf(expression.entries).map(({ name }) => name)]);
  const joined = elaborateJoins(joinsOf(expression.entries), { context: installed.context, hint: handled, tail: inner }, checker);
  const result = joined.result ?? handled ?? neverReturn(expression.loc);
  const body = checker.comput(expression.body, { context: { ...installed.context, joins: joined.joins }, hint: result, tail: inner });
  requireOutOfScope(body.term.type, { opened: installed.context, outer: context, loc: expression.loc });
  const entries = inWrittenOrder(expression.entries, { handlers: installed.entries, joins: joined.entries });
  return { term: { ...expression, entries, body: checked(checker.environment, body.term, result), type: result }, demand: combineDemands([installed.demand, joined.demand, body.demand]) };
};

const elaborateAbort: ComputRule<"abort"> = (expression) => ({ context }, checker) => {
  const target = context.aborts.at(-1);
  if (target === undefined) {fail(expression.loc, "abort is only allowed directly in a handler clause");}
  requireAbortPath(context, context.clauses.slice(-1), { loc: expression.loc, action: "abort" });
  const value = checker.value(expression.value, { context, hint: target });
  return { term: { ...expression, value: checked(checker.environment, value.term, target), type: neverReturn(expression.loc) }, demand: value.demand };
};

export { elaborateAbort, elaborateWith };

import type { Checker, ComputRule, Elaborated, ValueOf, ValueSite } from "#src/typing/elaboration.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { abortsOut } from "#src/typing/clause.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { noDemand } from "#src/effects/demand.ts";
import { normalize } from "#src/types/normalize.ts";

// A thunk body sees no enclosing join or handler; inside a handler clause it may still abort to the clause, which jails the thunk there.
const isolated = (context: CheckContext): CheckContext => ({ ...context, joins: new Map(), allowFunctionAbort: false });
// A thunk is jailed in every scope it touches: the capability variables it uses, and the call scopes of the parameters it holds.
const capturedScopes = (expression: ValueOf<"thunk">, context: CheckContext): readonly string[] => {
  const free = freeNames(expression.body);
  const held = free.values.flatMap((name) => {
    const type = context.values.get(name);
    return type === undefined ? [] : capturesOf(context.aliases, type);
  });
  const clause = abortsOut(expression.body) ? context.clauses.slice(-1) : [];
  return [...new Set([...free.capabilities.filter((name) => context.capabilities.has(name)), ...held, ...clause])];
};

// A thunk takes its capabilities when it is made, and keeps the creation site's evidence for them: its body may use the capability variables in scope, which it captures, and the named parameters of the function it produces. It has no effect set of its own, so the body gets none from the surrounding requirement or row.
const elaborateThunk = (expression: ValueOf<"thunk">, site: ValueSite, checker: Checker): Elaborated<TypedValue> => {
  const context = { ...isolated(site.context), effects: new Map(), effectRows: new Set<string>() };
  const body = checker.comput(expression.body, { context, hint: undefined, tail: true });
  const captures = capturedScopes(expression, site.context);
  return { term: { ...expression, body: body.term, evidenceKeys: [], type: { kind: "thunk", effects: [], computation: body.term.type, captures, loc: expression.loc } }, demand: noDemand };
};

const elaborateForce: ComputRule<"force"> = (expression) => ({ context }, checker) => {
  const value = checker.value(expression.value, { context, hint: undefined });
  const type = normalize(checker.environment.aliases, value.term.type);
  if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
  // A thunk body may abort through a capability it captured.
  return { term: { ...expression, value: value.term, evidence: [], forwardsRow: false, mayAbort: type.captures.length > 0, type: type.computation }, demand: value.demand };
};

export { elaborateForce, elaborateThunk };

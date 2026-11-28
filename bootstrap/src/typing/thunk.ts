import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, ComputRule, Elaborated, ValueOf, ValueSite } from "#src/typing/elaboration.ts";
import { abortsOf, capturesOf } from "#src/types/equivalence.ts";
import { abortsOut, capabilityAborts } from "#src/typing/clause.ts";
import type { Type } from "#src/syntax.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { noDemand } from "#src/effects/demand.ts";
import { normalize } from "#src/types/normalize.ts";

// A thunk body sees no enclosing join or handler; inside a handler clause it may still abort to the clause, which makes the thunk local there.
const isolated = (context: CheckContext): CheckContext => ({ ...context, joins: new Map(), allowFunctionAbort: false });
// A thunk is local to every scope it touches: the capability variables it uses, and the call scopes of the parameters it holds.
const capturedScopes = (expression: ValueOf<"thunk">, context: CheckContext): readonly string[] => {
  const free = freeNames(expression.body);
  const held = free.values.flatMap((name) => {
    const type = context.values.get(name);
    return type === undefined ? [] : capturesOf(context.aliases, type);
  });
  const clause = abortsOut(expression.body) ? context.clauses.slice(-1) : [];
  return [...new Set([...free.capabilities.filter((name) => context.capabilities.has(name)), ...held, ...clause])];
};

// A thunk aborts when it uses a capability variable of a cap with an aborting operation, aborts to its clause, or holds a value that may abort.
const thunkAborts = (expression: ValueOf<"thunk">, scene: { readonly captures: readonly string[]; readonly context: CheckContext; readonly environment: Environment }): boolean => {
  const { captures, context, environment } = scene;
  const capabilityVariable = (name: string): boolean => capabilityAborts(environment, context.capabilities.get(name)?.capability);
  const held = freeNames(expression.body).values.some((name) => abortsOf(environment.aliases, context.values.get(name) ?? { kind: "tuple", items: [], loc: expression.loc }));
  return held || captures.some((name) => context.clauses.includes(name) || capabilityVariable(name));
};

// The abort mark goes on the function a thunk holds, inside its forall when it is polymorphic, since `thunk!` is only for `return T`.
const markedFunction = (aliases: Environment["aliases"], computation: Type): Type | undefined => {
  const normal = normalize(aliases, computation);
  if (normal.kind === "function") {return { ...normal, aborts: true };}
  const body = normal.kind === "forall" ? normalize(aliases, normal.body) : undefined;
  return normal.kind === "forall" && body?.kind === "function" ? { ...normal, body: { ...body, aborts: true } } : undefined;
};

// A thunk that may abort is `thunk! return T` or holds an `fn!`; the spec has no notation for an aborting handler or bundle thunk yet.
const thunkType = (expression: ValueOf<"thunk">, scene: { readonly computation: Type; readonly captures: readonly string[]; readonly aborts: boolean; readonly environment: Environment }): Type => {
  const { aliases } = scene.environment;
  const thunk = (aborts: boolean, computation: Type): Type => ({ kind: "thunk", aborts, effects: [], computation, captures: scene.captures, loc: expression.loc });
  if (!scene.aborts) {return thunk(false, scene.computation);}
  const marked = markedFunction(aliases, scene.computation);
  if (marked !== undefined) {return thunk(false, marked);}
  if (normalize(aliases, scene.computation).kind === "return") {return thunk(true, scene.computation);}
  return fail(expression.loc, "this thunk may abort, but the notation for an aborting handler or bundle thunk is undecided");
};

// A thunk takes its capabilities when it is made, and keeps the creation site's evidence for them: its body may use the capability variables in scope, which it captures, and the named parameters of the function it produces. It has no effect set of its own, so the body gets none from the surrounding requirement.
const elaborateThunk = (expression: ValueOf<"thunk">, site: ValueSite, checker: Checker): Elaborated<TypedValue> => {
  const context = { ...isolated(site.context), effects: new Map() };
  const body = checker.comput(expression.body, { context, hint: undefined, tail: true });
  const captures = capturedScopes(expression, site.context);
  const aborts = thunkAborts(expression, { captures, context: site.context, environment: checker.environment });
  return { term: { ...expression, body: body.term, evidenceKeys: [], type: thunkType(expression, { computation: body.term.type, captures, aborts, environment: checker.environment }) }, demand: noDemand };
};

const elaborateForce: ComputRule<"force"> = (expression) => ({ context }, checker) => {
  const value = checker.value(expression.value, { context, hint: undefined });
  const type = normalize(checker.environment.aliases, value.term.type);
  if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
  if (type.aborts && context.abortForbidden !== undefined) {fail(expression.loc, `the clause of ${context.abortForbidden} forces a thunk! that may abort, but the operation is not fn!`);}
  // A thunk body may abort through a capability it captured.
  return { term: { ...expression, value: value.term, evidence: [], mayAbort: type.captures.length > 0, type: type.computation }, demand: value.demand };
};

export { elaborateForce, elaborateThunk };

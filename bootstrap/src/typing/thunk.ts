import type { Capture, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, ComputRule, Elaborated, ValueOf, ValueSite } from "#src/typing/elaboration.ts";
import type { TypedComput, TypedValue } from "#src/typing/typed.ts";
import { abortsOf, captureId, capturesOf, distinctCaptures, hasCapture, normalize } from "#src/types/equivalence.ts";
import { abortsOut, capabilityMayAbort, captureAborts, requireAbortPath } from "#src/typing/clause.ts";
import { changed, made, variableCapture } from "#src/syntax.ts";
import { cellAllocation } from "#src/typing/allocation.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { notTail } from "#src/typing/elaboration.ts";
import { outerVariables } from "#src/effects/variables.ts";

// A thunk body sees no enclosing join or handler; inside a handler clause it may still abort to the clause, which makes the thunk local there.
const isolated = (context: CheckContext): CheckContext => ({ ...context, joins: new Map(), allowFunctionAbort: false, boundaries: [], abortTargets: new Map([...context.abortTargets.keys()].map((target) => [target, 0])) });
// A thunk is local to every scope it touches: the capability variables it uses, and the call scopes of the parameters it holds.
// The body is the elaborated one, whose cells name the Alloc they are built from.
const capturedScopes = (body: TypedComput, context: CheckContext): readonly Capture[] => {
  const free = freeNames(body);
  const held = free.values.flatMap((name) => {
    const type = context.values.get(name);
    return type === undefined ? [] : capturesOf(context.aliases, type);
  });
  const clause = abortsOut(body) ? context.clauses.slice(-1) : [];
  return distinctCaptures(context.aliases, [...free.capabilities.map((variable) => variableCapture(variable)).filter((capture) => context.capabilities.has(captureId(context.aliases, capture))), ...held, ...clause]);
};

// A thunk aborts when it uses a capability variable of a cap with an aborting operation, aborts to its clause, or holds a value that may abort.
const thunkAborts = (expression: ValueOf<"thunk">, scene: { readonly captures: readonly Capture[]; readonly context: CheckContext; readonly environment: Environment }): boolean => {
  const { captures, context, environment } = scene;
  const aborts = captureAborts(context, environment);
  // A global function is not held: one that may abort does so through a variable the thunk captures, or a with inside it.
  const held = freeNames(expression.body).values.some((name) => {
    const type = context.values.get(name);
    return type !== undefined && type !== context.globals.get(name) && abortsOf(environment.aliases, type, aborts);
  });
  return held || captures.some((capture) => aborts(capture));
};

// The abort mark goes on the function a thunk holds, inside its forall when it is polymorphic, since `thunk!` is only for `return T`.
const markedFunction = (aliases: Environment["aliases"], computation: Type): Type | undefined => {
  const normal = normalize(aliases, computation);
  if (normal.kind === "function") {return changed(normal, { aborts: true });}
  const body = normal.kind === "forall" ? normalize(aliases, normal.body) : undefined;
  return normal.kind === "forall" && body?.kind === "function" ? changed(normal, { body: changed(body, { aborts: true }) }) : undefined;
};

// Handler and bundle thunks retain their unmarked computation types.
const thunkType = (expression: ValueOf<"thunk">, scene: { readonly computation: Type; readonly captures: readonly Capture[]; readonly aborts: boolean; readonly environment: Environment }): Type => {
  const { aliases } = scene.environment;
  const thunk = (aborts: boolean, computation: Type): Type => made({ kind: "thunk", aborts, effects: [], computation, captures: scene.captures });
  if (!scene.aborts) {return thunk(false, scene.computation);}
  const marked = markedFunction(aliases, scene.computation);
  if (marked !== undefined) {return thunk(false, marked);}
  return thunk(true, scene.computation);
};

// A thunk takes its capabilities when it is made, and keeps the creation site's evidence for them: its body may use the capability variables in scope, which it captures, and the named parameters of the function it produces. It has no effect set of its own, so the body gets none from the surrounding requirement.
const elaborateThunk = (expression: ValueOf<"thunk">, site: ValueSite, checker: Checker): Elaborated<TypedValue> => {
  const context = { ...isolated(site.context), capabilities: outerVariables(site.context.capabilities), thunkBody: expression.body };
  const body = checker.comput(expression.body, { context, hint: undefined, tail: notTail });
  // A thunk that captures anything is a cell built from the Alloc in scope, which it captures too.
  const { captured, allocator, demand } = cellAllocation(body.term, site.context, { loc: expression.loc });
  const captures = distinctCaptures(site.context.aliases, [...capturedScopes(body.term, site.context), ...captured]);
  const computation = normalize(checker.environment.aliases, body.term.type);
  const aborts = thunkAborts(expression, { captures, context: site.context, environment: checker.environment }) || (computation.kind === "handler" || computation.kind === "bundle") && abortsOf(checker.environment.aliases, computation, captureAborts(site.context, checker.environment));
  const term = { ...expression, body: body.term, receives: [], type: thunkType(expression, { computation: body.term.type, captures, aborts, environment: checker.environment }) };
  return { term: allocator === undefined ? term : { ...term, allocator }, demand };
};

// A thunk body may abort through a clause it captured, or a capability variable whose cap may abort. The mark of a
// Thunk whose body may abort sits on the function it yields (markedFunction), so forcing one whose function is fn! may abort too.
const forcedBodyMayAbort = (type: Extract<Type, { readonly kind: "thunk" }>, context: CheckContext, environment: Environment): boolean => {
  const capturedAborts = type.captures.some((capture) => {
    const variable = context.capabilities.get(captureId(context.aliases, capture));
    return hasCapture(context.aliases, context.clauses, capture) || variable !== undefined && capabilityMayAbort(environment, variable.capability);
  });
  return capturedAborts || markedFunction(context.aliases, type.computation) !== undefined && abortsOf(context.aliases, type.computation);
};

const elaborateForce: ComputRule<"force"> = (expression) => ({ context }, checker) => {
  const value = checker.value(expression.value, { context, hint: undefined });
  const type = normalize(checker.environment.aliases, value.term.type);
  if (type.kind !== "thunk") {fail(expression.loc, "force requires a thunk");}
  const computation = normalize(context.aliases, type.computation);
  const derived = (computation.kind === "handler" || computation.kind === "bundle") && abortsOf(context.aliases, type, captureAborts(context, checker.environment));
  if (type.aborts || derived) {requireAbortPath(context, type.captures, { loc: expression.loc, action: computation.kind === "return" ? "forces a thunk! that may abort" : "forces a thunk that may abort" });}
  return { term: { ...expression, value: value.term, evidence: [], mayAbort: type.aborts || derived || forcedBodyMayAbort(type, context, checker.environment), type: type.computation }, demand: value.demand };
};

export { elaborateForce, elaborateThunk };

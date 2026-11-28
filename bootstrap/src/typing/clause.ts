import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Comput, EffectReference, Loc, OperationEntry, Type, Value } from "#src/syntax.ts";
import { childrenOf, freeNames } from "#src/scope/traverse.ts";
import type { Site } from "#src/typing/elaboration.ts";
import { capturesOf } from "#src/types/equivalence.ts";
import { describe } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { nextScope } from "#src/typing/parameters.ts";

// A handler clause may abort to its handler's result; the clause is a scope of its own, which anything that aborts is jailed in.
const enterClause = (context: CheckContext, result: Type): CheckContext => ({
  ...context,
  aborts: [...context.aborts, result],
  clauses: [...context.clauses, nextScope(context)],
  allowFunctionAbort: true,
  abortForbidden: undefined,
});

// Whether a term aborts to the clause around it; an abort inside a nested handler clause goes to that handler.
const abortsOut = (term: Value | Comput): boolean => term.kind === "abort" || (term.kind !== "handler" && childrenOf(term).some((child) => abortsOut(child.node)));

// The capability variables a handler uses from outside, and everything the values it holds are jailed in; the handler is jailed in their scopes.
const handlerCaptures = (expression: Comput, context: CheckContext): string[] => {
  const free = freeNames(expression);
  const held = free.values.flatMap((name) => capturesOf(context.aliases, context.values.get(name) ?? { kind: "tuple", items: [], loc: expression.loc }));
  return [...new Set([...free.capabilities.filter((name) => context.capabilities.has(name)), ...held])];
};

// A with is a scope: a thunk, handler or tuple that captured a capability variable it binds is jailed there, and the type of the with cannot mention it.
const requireOutOfScope = (type: Type, scene: { readonly opened: CheckContext; readonly outer: CheckContext; readonly loc: Loc }): void => {
  const leaked = capturesOf(scene.outer.aliases, type).find((capture) => scene.opened.capabilities.has(capture) && !scene.outer.capabilities.has(capture));
  if (leaked !== undefined) {fail(scene.loc, `${describe(type)} is imprisoned in the scope ${nextScope(scene.outer)} of capability '${leaked}' and cannot be the result of the with that binds it`);}
};

// The site of a clause of an operation without Abort, where abort is an error reported against the operation's name.
const abortSite = (site: Site, operation: OperationEntry, name: string): Site => operation.aborts ? site : { ...site, context: { ...site.context, abortForbidden: name } };

// A clause of an operation without Abort cannot abort, so every cap it can reach, through its effect set or a capability variable it captured, has no aborting operation.
// Effect rows are not examined: no rule says what an operation without Abort may do with one.
const requireNonAborting = (effects: readonly EffectReference[], scene: { readonly operation: OperationEntry; readonly name: string; readonly captured: readonly string[]; readonly context: CheckContext; readonly environment: Environment; readonly loc: Loc }): void => {
  if (scene.operation.aborts) {return;}
  const enclosing = scene.captured.find((name) => scene.context.clauses.includes(name));
  if (enclosing !== undefined) {fail(scene.loc, `the clause of ${scene.name} holds a value that aborts to an enclosing clause (scope ${enclosing}), but the operation's effect set lacks Abort`);}
  const reached = [...effects.flatMap((effect) => effect.kind === "capability" ? [effect.capability] : []), ...scene.captured.flatMap((name) => scene.context.capabilities.get(name)?.capability ?? [])];
  const aborting = reached.find((capability) => scene.environment.capabilities.get(capability)?.entries.some(({ aborts }) => aborts) === true);
  if (aborting !== undefined) {fail(scene.loc, `the clause of ${scene.name} cannot reach capability '${aborting}', which has an aborting operation, because the operation's effect set lacks Abort`);}
};

export { abortSite, abortsOut, enterClause, handlerCaptures, requireNonAborting, requireOutOfScope };

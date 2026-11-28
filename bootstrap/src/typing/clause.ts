import type { Comput, Loc, Type, Value } from "#src/syntax.ts";
import { childrenOf, freeNames } from "#src/scope/traverse.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { Of } from "#src/typing/elaboration.ts";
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
});

// Whether a term aborts to the clause around it; an abort inside a nested handler clause goes to that handler.
const abortsOut = (term: Value | Comput): boolean => term.kind === "abort" || (term.kind !== "handler" && childrenOf(term).some((child) => abortsOut(child.node)));

// The capability variables a handler uses from outside, and everything the values it holds are jailed in; the handler is jailed in their scopes.
const handlerCaptures = (expression: Of<"handler">, context: CheckContext): string[] => {
  const free = freeNames(expression);
  const held = free.values.flatMap((name) => capturesOf(context.aliases, context.values.get(name) ?? { kind: "tuple", items: [], loc: expression.loc }));
  return [...new Set([...free.capabilities.filter((name) => context.capabilities.has(name)), ...held])];
};

// A with is a scope: a thunk, handler or tuple that captured a capability variable it binds is jailed there, and the type of the with cannot mention it.
const requireOutOfScope = (type: Type, scene: { readonly opened: CheckContext; readonly outer: CheckContext; readonly loc: Loc }): void => {
  const leaked = capturesOf(scene.outer.aliases, type).find((capture) => scene.opened.capabilities.has(capture) && !scene.outer.capabilities.has(capture));
  if (leaked !== undefined) {fail(scene.loc, `${describe(type)} is imprisoned in the scope ${nextScope(scene.outer)} of capability '${leaked}' and cannot be the result of the with that binds it`);}
};

export { abortsOut, enterClause, handlerCaptures, requireOutOfScope };

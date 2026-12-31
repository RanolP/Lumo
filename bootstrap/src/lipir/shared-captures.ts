import type { Computed, Env, Of, Projection } from "#src/lipir/projection.ts";
import { childrenOf, freeNames } from "#src/scope/traverse.ts";
import type { Child } from "#src/scope/traverse.ts";
import type { Expr } from "#src/lipir/syntax.ts";
import { variable } from "#src/lipir/projection.ts";

// A function value owns each variable its environment holds once (lipir.typ 소유), and a let's name may stand for the
// Variable another name already has, as a dup's does. Two such names in one function value are two references LTIR counts,
// So the let's name gets a variable of its own there.

type Term = Child["node"];

const functionValues: ReadonlySet<string> = new Set<Term["kind"]>(["function", "handler", "thunk"]);

// Whether one function value in the term, outside any other, holds the name and one of the others.
const heldTogether = (term: Term, name: string, others: readonly string[]): boolean => {
  if (!functionValues.has(term.kind)) {return childrenOf(term).some((child) => heldTogether(child.node, name, others));}
  const { values } = freeNames(term);
  return values.includes(name) && others.some((other) => values.includes(other));
};

interface Binding { readonly env: Env; readonly projection: Projection }

/**
 * What a let's name stands for in its body: the value's variable, or its own when a function value holds both.
 * @param {Of<"let">} node The let.
 * @param {Expr} value The variable its value is in.
 * @param {Readonly<Binding>} binding The names in scope, and the projection.
 * @returns {Computed} The variable the name stands for, after the statements that bind it.
 */
const letVariable = (node: Of<"let">, value: Expr, { env, projection }: Readonly<Binding>): Computed => {
  const others = [...env.keys()].filter((name) => {
    const held = env.get(name);
    return value.kind === "var" && held?.kind === "var" && held.name === value.name && name !== node.name;
  });
  if (others.length === 0 || !heldTogether(node.body, node.name, others)) {return { stmts: [], expr: value };}
  const type = projection.lowering.lower(node.value.type);
  const name = projection.local("shared", type);
  return { stmts: [{ kind: "let", name, type, value }], expr: variable(name) };
};

export { letVariable };

// Where the last assignment to a name is written in a threaded expression, for a proof's error to point to.
import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import { children, patternBindings } from "#src/lumo/typing/elaborated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

const declaredHere = (expression: Expression): readonly Binding[] => {
  if (expression.kind === "match") { return expression.arms.flatMap((arm) => patternBindings(arm.patterns[0])); }
  return expression.kind === "block" ? expression.statements.flatMap((statement) => statement.kind === "let" ? [statement.binding] : []) : [];
};

// A closure's body assigns nothing outside it.
const changes = (expression: Expression, name: string): readonly Loc[] => [
  ...declaredHere(expression).flatMap((binding) => binding.name === name && binding.changed !== undefined ? [binding.changed] : []),
  ...expression.kind === "closure" ? [] : children(expression).flatMap((child) => changes(child, name)),
];

const lastChange = (expression: Expression, name: string): Loc | undefined => changes(expression, name).toSorted((first, second) => first.line - second.line || first.column - second.column).at(-1);

export { lastChange };

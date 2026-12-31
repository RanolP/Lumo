import type { Binding, Expression } from "#src/lumo/typing/elaborated.ts";
import { children, patternBindings } from "#src/lumo/typing/elaborated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";

// Which names an expression changes, gives a value, binds and reads, and where it changes them last.

// What this pass looks into: a closure's body is threaded on its own.
const outsideClosures = (expression: Expression): readonly Expression[] => expression.kind === "closure" ? [] : children(expression);
const writing = new WeakMap<Expression, boolean>();
// Whether an expression assigns or passes mut or let arguments outside any closure in it.
const writes = (expression: Expression): boolean => {
  const known = writing.get(expression);
  if (known !== undefined) { return known; }
  const found = expression.kind === "assign" || (expression.kind === "call" && expression.arguments.some((arg) => arg.place !== undefined)) || outsideClosures(expression).some((child) => writes(child));
  writing.set(expression, found);
  return found;
};
// The names an expression may change.
const written = (expression: Expression): readonly Binding[] => {
  const passed = expression.kind === "call" ? expression.arguments.flatMap((arg) => arg.place?.mode === "mut" ? [arg.place.binding] : []) : [];
  const own = expression.kind === "assign" ? [expression.place.binding] : passed;
  return [...new Set([...own, ...outsideClosures(expression).flatMap((child) => written(child))])];
};
// The names an expression gives a whole value on every path through it.
const assigned = (expression: Expression): Readonly<ReadonlySet<Binding>> => {
  if (expression.kind === "match") {
    const arms = expression.arms.map((arm) => assigned(arm.body));
    const every = [...arms.at(0) ?? []].filter((binding) => arms.every((arm: Readonly<ReadonlySet<Binding>>) => arm.has(binding)));
    return new Set([...assigned(expression.subject), ...every]);
  }
  const own = expression.kind === "assign" && expression.place.path.length === 0 ? [expression.place.binding] : [];
  const found = new Set(own);
  for (const child of outsideClosures(expression)) { for (const binding of assigned(child)) { found.add(binding); } }
  return found;
};

// The names a block's lets or a match's patterns bind.
const ownDeclared = (expression: Expression): readonly Binding[] => {
  if (expression.kind === "block") { return expression.statements.flatMap((statement) => statement.kind === "let" ? [statement.binding] : []); }
  return expression.kind === "match" ? expression.arms.flatMap((arm) => patternBindings(arm.patterns[0])) : [];
};
// The names an expression binds itself, outside any closure in it: they hold no value before it.
const declared = (expression: Expression): Readonly<ReadonlySet<Binding>> => {
  const found = new Set(ownDeclared(expression));
  for (const child of outsideClosures(expression)) { for (const binding of declared(child)) { found.add(binding); } }
  return found;
};

// The names among `wanted` that an expression reads. An impl written inline may read any of them.
const readNames = (expression: Expression, wanted: Readonly<ReadonlySet<Binding>>): Readonly<ReadonlySet<Binding>> => {
  const found = new Set<Binding>();
  const waiting = [expression];
  for (let next = waiting.pop(); next !== undefined && found.size < wanted.size; next = waiting.pop()) {
    if (next.kind === "block" && next.chosen?.some(({ impl }) => impl.inline !== undefined) === true) { return wanted; }
    if (next.kind === "reference" && wanted.has(next.binding)) { found.add(next.binding); }
    waiting.push(...children(next));
  }
  return found;
};

// Where an expression gives a name its values: each assignment to it and each call that takes it as a mut or let argument.
const changes = (expression: Expression, root: Binding): readonly Loc[] => {
  const assigns = expression.kind === "assign" && expression.place.binding === root ? [expression.value.loc] : [];
  const passes = expression.kind === "call" && expression.arguments.some((arg) => arg.place?.binding === root) ? [expression.loc] : [];
  return [...assigns, ...passes, ...outsideClosures(expression).flatMap((child) => changes(child, root))];
};
// Where the last of them is written, for a proof's error to point to.
const lastChange = (expression: Expression, root: Binding): Loc | undefined => changes(expression, root).toSorted((first, second) => first.line - second.line || first.column - second.column).at(-1);

export { assigned, declared, lastChange, readNames, writes, written };

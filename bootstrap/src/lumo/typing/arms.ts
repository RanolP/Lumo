// A match with a guard that writes a mut or let place leaves elaboration as plain matches (lumo.typ, match): which guards
// Ran before an arm depends on the path to it, so the places' values there would need a join of their own. An arm whose
// Pattern has alternatives becomes one arm per alternative, each with its own copy of the guard and the body. A guarded arm
// `p if g => b` becomes `p => match g { Bool.true => b, Bool.false => rest }`, where rest matches the subject again against
// The arms after it. The arms before it with no guard are kept too, so rest stays exhaustive. Every other match keeps its
// Or-patterns and guards, which lowering shares through join points (lumo/lowering/declarations.ts).
import type { Binding, Expression, Pattern } from "#src/lumo/typing/elaborated.ts";
import type { EnumDefinition, Mode, Type } from "#src/lumo/typing/types.ts";
import { Copier } from "#src/lumo/typing/copy.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { fail } from "#src/lumo/typing/types.ts";

type Arm = Extract<Expression, { readonly kind: "match" }>["arms"][number];
// An arm before guards are lowered: its pattern has no alternatives left, and it may have a guard.
interface Row { readonly loc: Loc; readonly pattern: Pattern; readonly guard: Expression | undefined; readonly body: Expression }
interface Shape { readonly type: Type; readonly mode: Mode; readonly loc: Loc }

const copyRow = (row: Row): Row => {
  const copier = new Copier();
  const pattern = copier.pattern(row.pattern);
  return { ...row, pattern, guard: row.guard === undefined ? undefined : copier.expression(row.guard), body: copier.expression(row.body) };
};

// One row per alternative of an arm. The first keeps the arm's guard and body; each other alternative gets copies, with its
// Bindings new, since the alternatives share the bindings they bind.
const alternativeRows = (arm: { readonly loc: Loc; readonly guard: Expression | undefined; readonly body: Expression }, alternatives: readonly Pattern[]): readonly Row[] =>
  alternatives.map((pattern, index) => {
    const row = { loc: arm.loc, pattern, guard: arm.guard, body: arm.body };
    return index === 0 ? row : copyRow(row);
  });

const boolPattern = (definition: EnumDefinition, name: "true" | "false", loc: Loc): Pattern => {
  const variant = definition.variants.find((candidate) => candidate.name === name);
  if (variant === undefined) { return fail(loc, `internal error: Bool has no variant ${name}`); }
  return { kind: "variant", loc, type: { kind: "enum", definition, arguments: [] }, variant, fields: [] };
};

const MatchBuilder = class {
  private readonly subject: Expression;
  private readonly shape: Shape;
  private readonly bool: EnumDefinition;
  public constructor(subject: Expression, options: Shape & { readonly bool: EnumDefinition }) {
    this.subject = subject;
    this.shape = { type: options.type, mode: options.mode, loc: options.loc };
    this.bool = options.bool;
  }
  public match(rows: readonly Row[]): Expression {
    const arms = rows.map((row, index): Arm => ({ loc: row.loc, patterns: [row.pattern], guard: undefined, body: this.armBody(rows, index), slotMode: "computation" }));
    return { ...this.shape, kind: "match", subject: this.subject, arms };
  }
  // A guarded row's body is `match g { Bool.true => body, Bool.false => rest }`, where rest tries the rows after it.
  private armBody(rows: readonly Row[], index: number): Expression {
    const { guard, body } = rows[index];
    if (guard === undefined) { return body; }
    const rest = [...rows.slice(0, index).filter((row) => row.guard === undefined), ...rows.slice(index + 1)].map((row) => copyRow(row));
    const arms: readonly Arm[] = [
      { loc: guard.loc, patterns: [boolPattern(this.bool, "true", guard.loc)], guard: undefined, body, slotMode: "computation" },
      { loc: guard.loc, patterns: [boolPattern(this.bool, "false", guard.loc)], guard: undefined, body: this.match(rest), slotMode: "computation" },
    ];
    return { ...this.shape, loc: guard.loc, kind: "match", subject: guard, arms };
  }
};

// The match the rows make. With a guard among them, the subject is held in a name first, so every arm that matches it
// Again reads the same value without computing it again.
const rowsMatch = (subject: Expression, rows: readonly Row[], options: Shape & { readonly bool: () => EnumDefinition }): Expression => {
  const { type, mode, loc } = options;
  if (rows.every((row) => row.guard === undefined)) {
    return { loc, type, mode, kind: "match", subject, arms: rows.map((row): Arm => ({ loc: row.loc, patterns: [row.pattern], guard: undefined, body: row.body, slotMode: "computation" })) };
  }
  const held: Binding = { kind: "local", name: "subject", type: subject.type, loc: subject.loc };
  const reference: Expression = { loc: subject.loc, type: subject.type, mode: subject.mode, kind: "reference", binding: held };
  const match = new MatchBuilder(reference, { type, mode, loc, bool: options.bool() }).match(rows);
  return { loc, type, mode, kind: "block", statements: [{ kind: "let", loc: subject.loc, binding: held, value: subject, slotMode: "computation" }], result: match };
};

// Whether an expression assigns a place or passes one as a mut or let argument. A closure in it may not hold such a place.
const writesPlace = (expression: Expression): boolean => {
  switch (expression.kind) {
    case "assign": { return true; }
    case "call": { return expression.arguments.some((arg) => arg.place !== undefined || writesPlace(arg.expression)) || writesPlace(expression.callee); }
    case "tuple": case "variant": { return expression.fields.some((field) => writesPlace(field.expression)); }
    case "block": { return expression.statements.some((statement) => writesPlace(statement.kind === "let" ? statement.value : statement.expression)) || (expression.result !== undefined && writesPlace(expression.result)); }
    case "match": { return writesPlace(expression.subject) || expression.arms.some((arm) => (arm.guard !== undefined && writesPlace(arm.guard)) || writesPlace(arm.body)); }
    case "abort": { return writesPlace(expression.value); }
    case "closure": case "reference": case "integer": case "string": case "unit": { return false; }
    default: { const exhaustive: never = expression; return exhaustive; }
  }
};

export type { Row };
export { alternativeRows, rowsMatch, writesPlace };

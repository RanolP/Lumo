import type { Binding, Expression, Pattern as LumoPattern } from "#src/lumo/typing/elaborated.ts";
import type { Capture, Comput, NameValue, Pattern } from "#src/syntax.ts";
import type { EnumDefinition, Type as LumoType } from "#src/lumo/typing/types.ts";
import type { CellFacts } from "#src/lumo/lowering/cells.ts";
import { fail } from "#src/diagnostic.ts";
import { substitute } from "#src/lumo/typing/types.ts";

// What compiling a decision matrix takes from the lowering around it: fresh names, an enum variant's tag, the body of a
// Row whose patterns are all decided, and the test of a decided row's guard, which tries the rows after it when it fails.
interface MatrixLowering {
  readonly fresh: (name: string) => string;
  readonly tag: (definition: EnumDefinition, variant: string) => string;
  readonly leaf: (row: MatchRow, subjects: readonly MatchSubject[]) => Comput;
  readonly guard?: (row: MatchRow, subjects: readonly MatchSubject[], branches: GuardBranches) => Comput;
  readonly cells: CellFacts;
}
// What a guard's test runs when the guard holds and when it does not.
export interface GuardBranches { readonly taken: () => Comput; readonly failed: () => Comput }

export interface MatchSubject {
  readonly value: NameValue;
  readonly type: LumoType;
  readonly captures: readonly Capture[];
}
export interface MatchRow {
  readonly loc: Expression["loc"];
  readonly patterns: readonly LumoPattern[];
  // The arm the row is one alternative of, and that arm's guard.
  readonly arm: number;
  readonly guard: Expression | undefined;
  readonly body: Expression;
  readonly bindings: readonly (readonly [Binding, MatchSubject])[];
}

export const tuplePattern = (patterns: readonly LumoPattern[]): boolean => patterns.some((pattern) => pattern.kind === "tuple" || pattern.kind === "variant" && tuplePattern(pattern.fields));

export const matchTuple = (rows: readonly MatchRow[], subjects: readonly MatchSubject[], context: { readonly column: number; readonly loc: Expression["loc"]; readonly fresh: () => string; readonly next: (rows: readonly MatchRow[], subjects: readonly MatchSubject[]) => Comput }): Comput => {
  const { column, loc } = context;
  const subject = subjects[column];
  if (subject.type.kind !== "tuple" && subject.type.kind !== "unit") { return fail(loc, "tuple pattern requires a tuple"); }
  const types = subject.type.kind === "tuple" ? subject.type.elements : [];
  const fields = types.map((type): MatchSubject => ({ value: { kind: "name", name: context.fresh(), loc }, type, captures: subject.captures }));
  const specialized = rows.map((row): MatchRow => {
    const pattern = row.patterns[column];
    const patterns = pattern.kind === "tuple" ? pattern.fields : fields.map((field): LumoPattern => ({ kind: "wildcard", loc, type: field.type }));
    return { ...row, patterns: [...row.patterns.slice(0, column), ...patterns, ...row.patterns.slice(column + 1)], bindings: pattern.kind === "binding" ? [...row.bindings, [pattern.binding, subject]] : row.bindings };
  });
  return { kind: "match", loc, value: subject.value, cases: [{ loc, pattern: { kind: "tuplePattern", loc, items: fields.map((field) => ({ kind: "capturePattern", loc, name: field.value.name })) }, body: context.next(specialized, [...subjects.slice(0, column), ...fields, ...subjects.slice(column + 1)]) }] };
};

// A subject of a recursive enum is unrolled to its variant before a match takes it apart.
export const unroll = (value: NameValue, type: LumoType, context: { readonly fresh: () => string; readonly next: (raw: NameValue) => Comput; readonly cells: CellFacts }): Comput => {
  if (type.kind !== "enum" || !context.cells.isRecursive(type.definition)) { return context.next(value); }
  const name = context.fresh();
  return { kind: "let", loc: value.loc, name, value: { kind: "return", loc: value.loc, value: { kind: "unroll", loc: value.loc, value } }, body: context.next({ kind: "name", loc: value.loc, name }) };
};

// A pattern that tests an integer, itself or in a part: the rows that take any value reach every value's case.
export const testsInteger = (pattern: LumoPattern): boolean => pattern.kind === "integer" || ((pattern.kind === "tuple" || pattern.kind === "variant") && pattern.fields.some((field) => testsInteger(field)));

// A match needs a decision matrix when a pattern takes apart a tuple, or a variant whose field is a pattern that must be
// Decided itself.
export const needsDecision = (pattern: LumoPattern, cells: CellFacts): boolean => pattern.kind === "tuple" || pattern.kind === "variant" && pattern.fields.some((field) => field.kind === "tuple" || field.kind === "integer" || field.kind === "variant" && (field.type.kind === "enum" && (field.type.definition.variants.length > 1 || cells.isRecursive(field.type.definition)) || needsDecision(field, cells)));

// Nested patterns lowered as a decision matrix: each step matches the first column some row still takes apart.
export const MatchMatrix = class {
  private readonly lowering: MatrixLowering;
  public constructor(lowering: MatrixLowering) { this.lowering = lowering; }
  private static specialize(rows: readonly MatchRow[], column: number, selection: { readonly variant: Extract<LumoPattern, { readonly kind: "variant" }>["variant"]; readonly fields: readonly MatchSubject[]; readonly subject: MatchSubject }): readonly MatchRow[] {
    return rows.flatMap((row) => {
      const pattern = row.patterns[column];
      if (pattern.kind === "variant" && pattern.variant !== selection.variant) { return []; }
      const fields: readonly LumoPattern[] = pattern.kind === "variant" ? pattern.fields : selection.fields.map((field) => ({ kind: "wildcard", loc: pattern.loc, type: field.type }));
      return [{ ...row, patterns: [...row.patterns.slice(0, column), ...fields, ...row.patterns.slice(column + 1)], bindings: pattern.kind === "binding" ? [...row.bindings, [pattern.binding, selection.subject] satisfies readonly [Binding, MatchSubject]] : row.bindings }];
    });
  }
  public matrix(rows: readonly MatchRow[], subjects: readonly MatchSubject[], loc: Expression["loc"]): Comput {
    const row = rows.at(0);
    if (row === undefined) { return fail(subjects[0].value.loc, "non-exhaustive lowered match"); }
    const column = row.patterns.findIndex((pattern) => pattern.kind === "variant" || pattern.kind === "tuple" || pattern.kind === "integer");
    if (column === -1) { return this.decided(rows, subjects, loc); }
    return this.column(rows, subjects, { loc, column });
  }
  // A decided row is taken when its guard holds; when it does not, the rows after it, which are where this path left them,
  // Decide the rest (lumo.typ, match).
  private decided(rows: readonly MatchRow[], subjects: readonly MatchSubject[], loc: Expression["loc"]): Comput {
    const [row] = rows;
    const { guard } = this.lowering;
    if (row.guard === undefined) { return this.lowering.leaf(row, subjects); }
    if (guard === undefined) { return fail(row.loc, "internal error: a guard reached a matrix that cannot test it"); }
    return guard(row, subjects, { taken: () => this.lowering.leaf(row, subjects), failed: () => this.matrix(rows.slice(1), subjects, loc) });
  }
  private column(rows: readonly MatchRow[], subjects: readonly MatchSubject[], context: { readonly loc: Expression["loc"]; readonly column: number }): Comput {
    const { column } = context;
    const subject = subjects[column];
    if (subject.type.kind === "tuple" || subject.type.kind === "unit") { return matchTuple(rows, subjects, { column, loc: context.loc, fresh: () => this.lowering.fresh("p"), next: (specialized, fields) => this.matrix(specialized, fields, context.loc) }); }
    if (subject.type.kind === "integer") { return this.integer(rows, subjects, context); }
    if (subject.type.kind !== "enum") { return fail(subject.value.loc, "variant pattern requires an enum"); }
    return this.enum(rows, subjects, { ...context, subject: { ...subject, type: subject.type } });
  }
  // An integer column: a case for each value its rows name, then one for every other value. A row that takes any value
  // Goes on in each of them.
  private integer(rows: readonly MatchRow[], subjects: readonly MatchSubject[], { column, loc }: { readonly loc: Expression["loc"]; readonly column: number }): Comput {
    const subject = subjects[column];
    const values = new Set(rows.flatMap((row) => {
      const pattern = row.patterns[column];
      return pattern.kind === "integer" ? [pattern.value] : [];
    }));
    const decide = (value: bigint | undefined): Comput => this.matrix(MatchMatrix.taking(rows, column, { value, subject }), subjects, loc);
    const cases = [...values].map((value) => {
      const pattern: Pattern = { kind: "tagPattern", loc, value: value.toString() };
      return { loc, pattern, body: decide(value) };
    });
    const other: Pattern = { kind: "capturePattern", loc, name: this.lowering.fresh("other") };
    return { kind: "match", loc, value: subject.value, cases: [...cases, { loc, pattern: other, body: decide(undefined) }] };
  }
  // The rows a value takes, or with no value the rows that take any: their column is decided, so it holds `_`.
  private static taking(rows: readonly MatchRow[], column: number, { value, subject }: { readonly value: bigint | undefined; readonly subject: MatchSubject }): readonly MatchRow[] {
    return rows.flatMap((row) => {
      const pattern = row.patterns[column];
      if (pattern.kind === "integer" && pattern.value !== value) { return []; }
      const decided: LumoPattern = { kind: "wildcard", loc: pattern.loc, type: pattern.type };
      return [{ ...row, patterns: [...row.patterns.slice(0, column), decided, ...row.patterns.slice(column + 1)], bindings: pattern.kind === "binding" ? [...row.bindings, [pattern.binding, subject] satisfies readonly [Binding, MatchSubject]] : row.bindings }];
    });
  }
  private enum(rows: readonly MatchRow[], subjects: readonly MatchSubject[], context: { readonly loc: Expression["loc"]; readonly column: number; readonly subject: MatchSubject & { readonly type: Extract<LumoType, { readonly kind: "enum" }> } }): Comput {
    const { subject, column } = context;
    const replacements = new Map(subject.type.definition.typeParameters.map((parameter, index) => [parameter, subject.type.arguments[index]]));
    return unroll(subject.value, subject.type, { fresh: () => this.lowering.fresh("raw"), cells: this.lowering.cells, next: (value) => {
      const cases = subject.type.definition.variants.map((variant) => {
      const fields = variant.fields.map((field): MatchSubject => ({ value: { kind: "name", loc: rows[0].patterns[column].loc, name: this.lowering.fresh("p") }, type: substitute(field.type, replacements), captures: subject.captures }));
      const tag: Pattern = { kind: "tagPattern", loc: rows[0].patterns[column].loc, value: this.lowering.tag(subject.type.definition, variant.name) };
      const pattern: Pattern = fields.length === 0 ? tag : { kind: "tuplePattern", loc: rows[0].patterns[column].loc, items: [tag, ...fields.map((field): Pattern => ({ kind: "capturePattern", loc: field.value.loc, name: field.value.name }))] };
      return { loc: rows[0].loc, pattern, body: this.matrix(MatchMatrix.specialize(rows, column, { variant, fields, subject }), [...subjects.slice(0, column), ...fields, ...subjects.slice(column + 1)], rows[0].patterns[column].loc) };
    });
      return { kind: "match", loc: context.loc, value, cases };
    } });
  }
};

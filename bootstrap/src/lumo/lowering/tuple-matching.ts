import type { Binding, Expression, Pattern as LumoPattern } from "#src/lumo/typing/elaborated.ts";
import type { Comput, NameValue } from "#src/syntax.ts";
import type { Type as LumoType } from "#src/lumo/typing/types.ts";
import { fail } from "#src/diagnostic.ts";

export interface MatchSubject {
  readonly value: NameValue;
  readonly type: LumoType;
  readonly captures: readonly string[];
}
export interface MatchRow {
  readonly loc: Expression["loc"];
  readonly patterns: readonly LumoPattern[];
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

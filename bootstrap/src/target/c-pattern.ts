import type { Body, CValue } from "#src/target/c-values.ts";
import type { Pattern, Stmt } from "#src/lipir/syntax.ts";
import { addressOf, fieldOf, generic } from "#src/target/c-values.ts";
import { checkTargetLiteral } from "#src/types/integers.ts";
import { integerLiteral } from "#src/target/c-literal.ts";

// LIPIR patterns as C (lipir.typ 백엔드 C): a condition on a value, and the parts of the value its binds name. A record
// Pattern that starts with a tag selects that case of a sum.

type Bind = Extract<Pattern, { readonly kind: "bind" }>;

const tagOf = (value: Readonly<CValue>): string => generic(value.ctype) || value.ctype.kind === "sum" ? `(*(const int *)${addressOf(value)})` : `(${value.expression})`;

const selected = (pattern: Pattern, value: Readonly<CValue>): number | undefined => {
  if (value.ctype.kind !== "sum" || pattern.kind !== "record") {return undefined;}
  const first = pattern.items.at(0);
  const index = value.ctype.fields.findIndex((field) => first?.kind === "tag" && field.tag === first.value);
  return index === -1 ? undefined : index;
};

const partOf = (body: Readonly<Body>, value: Readonly<CValue>, path: { readonly index: number; readonly selected: number | undefined }): CValue => fieldOf(body, value, { index: path.index, ...path.selected !== undefined && { selected: path.selected } });

// The values an int holds are written bare; a wider one needs its suffix and the compared type.
const intMaximum = 2_147_483_647n;
const integerOperand = (body: Readonly<Body>, { value, type }: Extract<Pattern, { readonly kind: "int" }>): string => {
  const integer = BigInt(value);
  checkTargetLiteral(integer, type, body.types.pointerWidth);
  if (integer >= -intMaximum && integer <= intMaximum) {return value;}
  return `((${body.types.lower({ kind: "int", name: type }).native})${integerLiteral(value)})`;
};

const condition = (body: Readonly<Body>, pattern: Pattern, value: Readonly<CValue>): string => {
  switch (pattern.kind) {
    case "bind": { return "1"; }
    case "tag": { return `${tagOf(value)} == ${body.types.tag(pattern.value)}`; }
    case "int": { return `${value.expression} == ${integerOperand(body, pattern)}`; }
    case "record": {
      const chosen = selected(pattern, value);
      const head = chosen === undefined ? [] : [`${tagOf(value)} == ${body.types.tag(value.ctype.fields[chosen].tag ?? "")}`];
      const items = pattern.items.flatMap((item, index) => item.kind === "bind" || (chosen !== undefined && index === 0) ? [] : [`(${condition(body, item, partOf(body, value, { index, selected: chosen }))})`]);
      return [...head, ...items].join(" && ") || "1";
    }
    default: { return pattern satisfies never; }
  }
};

// Each bind of a pattern with the part of the value it names.
const binds = (body: Readonly<Body>, pattern: Pattern, value: Readonly<CValue>): readonly (readonly [Bind, CValue])[] => {
  if (pattern.kind === "bind") {return [[pattern, value]];}
  if (pattern.kind !== "record") {return [];}
  const chosen = selected(pattern, value);
  return pattern.items.flatMap((item, index) => binds(body, item, partOf(body, value, { index, selected: chosen })));
};

// A switch's cases with each run of cases that test a tag or an integer and do the same thing taken as one case, its
// Alternatives tried together: those patterns bind nothing and distinct values never overlap, so trying one beside an
// Earlier one of its run tries it no sooner than any case that could also take the value.
interface Alternatives { readonly patterns: readonly Pattern[]; readonly body: readonly Stmt[]; readonly key: string | undefined }
const literal = (pattern: Pattern): boolean => pattern.kind === "tag" || pattern.kind === "int";
// The earlier case of the current run that does what a case keyed so does, or -1.
const sameAs = (merged: readonly Alternatives[], run: number, key: string | undefined): number =>
  key === undefined ? -1 : merged.findIndex((alternatives, index) => index >= run && alternatives.key === key);

const mergedCases = (cases: readonly { readonly pattern: Pattern; readonly body: readonly Stmt[] }[]): readonly Alternatives[] => {
  const merged: Alternatives[] = [];
  let run = 0;
  for (const { pattern, body } of cases) {
    const key = literal(pattern) ? JSON.stringify(body) : undefined;
    const index = sameAs(merged, run, key);
    if (index === -1) { merged.push({ patterns: [pattern], body, key }); } else { merged[index] = { ...merged[index], patterns: [...merged[index].patterns, pattern] }; }
    run = key === undefined ? merged.length : run;
  }
  return merged;
};

export { binds, condition, mergedCases };

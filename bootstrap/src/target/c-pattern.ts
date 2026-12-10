import type { Body, CValue } from "#src/target/c-values.ts";
import { addressOf, fieldOf, generic } from "#src/target/c-values.ts";
import type { Pattern } from "#src/lipir/syntax.ts";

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

const condition = (body: Readonly<Body>, pattern: Pattern, value: Readonly<CValue>): string => {
  switch (pattern.kind) {
    case "bind": { return "1"; }
    case "tag": { return `${tagOf(value)} == ${body.types.tag(pattern.value)}`; }
    case "int": { return `${value.expression} == ${pattern.value}`; }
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

export { binds, condition };

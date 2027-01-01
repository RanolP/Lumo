import type { CField, CType, CTypeTable } from "#src/target/c-types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { expand } from "#src/lipir/types.ts";
import { numberLiteral } from "#src/target/c-literal.ts";
import { typeText } from "#src/lipir/type-text.ts";

// Values in a C function body (lipir.typ 백엔드 C). A value of a native C type is an rvalue; a value of a type with a
// Type parameter in it has no C type and is the address of bytes its witness sizes.

// A constant value is a static cell, which needs no counting.
interface CValue { readonly expression: string; readonly type: Type; readonly ctype: CType; readonly constant?: boolean }

// Where emitted code goes, and what it can reach: the program's types and definitions, and the witnesses in scope.
interface Body {
  readonly types: CTypeTable;
  readonly line: (...lines: readonly string[]) => void;
  readonly define: (...lines: readonly string[]) => void;
  readonly witnesses: Readonly<ReadonlyMap<string, string>>;
}

const generic = (type: CType): boolean => type.native === undefined;

// A C string literal of the text's UTF-8 bytes. Octal escapes take at most three digits, so a following digit stays a
// Character.
const octal = 8;
const octalDigits = 3;
const cBytes = (text: string): string => [...Buffer.from(text, "utf8")].map((byte) => {
  const character = String.fromCodePoint(byte);
  return /[ -~]/u.test(character) && !String.raw`"\?`.includes(character) ? character : `\\${byte.toString(octal).padStart(octalDigits, "0")}`;
}).join("");

// The witness of a type: a static table, a type parameter's, or one the body composes at run time, which the runtime
// Interns, so that cells hold it without copying (ltir.typ witness 전달). Each composing place keeps the last one.
const witness = (body: Readonly<Body>, type: Type): string => {
  const ctype = body.types.lower(type);
  if (ctype.witness !== undefined) {return ctype.witness;}
  const source = expand(body.types.declared, type);
  if (source.kind === "var") {return body.witnesses.get(source.name) ?? `(internal error: no witness for ${source.name})`;}
  const children = ctype.fields.map((field) => `{${witness(body, field.type.source)}, 0, ${field.tag === undefined ? 0 : body.types.tag(field.tag)}}`);
  const [fields, site, name] = [body.types.fresh("fields"), body.types.fresh("site"), body.types.fresh("witness")];
  body.line(
    `const LumoField ${fields}[] = {${children.join(", ")}};`,
    `static const LumoWitness *${site};`,
    `const LumoWitness *${name} = lumo_intern(&${site}, ${children.length}, ${fields}, ${ctype.kind === "sum"});`,
  );
  return name;
};

// A fresh zeroed variable of a type.
const storage = (body: Readonly<Body>, type: Type, prefix = "value"): CValue => {
  const ctype = body.types.lower(type);
  const name = body.types.fresh(prefix);
  if (generic(ctype)) {body.line(`_Alignas(max_align_t) unsigned char ${name}[(${witness(body, type)})->size];`, `memset(${name}, 0, sizeof ${name});`);}
  else {body.line(`${ctype.native} ${name} = {0};`);}
  return { expression: name, type, ctype };
};

const addressOf = (value: Readonly<CValue>): string => generic(value.ctype) ? value.expression : `&(${value.expression})`;

// A value in a variable of its own, so its address can be taken and it is evaluated once.
const held = (body: Readonly<Body>, value: Readonly<CValue>): CValue => {
  if (/^[A-Za-z_]\w*$/u.test(value.expression)) {return value;}
  if (generic(value.ctype)) {return value;}
  const name = body.types.fresh("held");
  body.line(`${value.ctype.native} ${name} = ${value.expression};`);
  return { ...value, expression: name };
};

const assign = (body: Readonly<Body>, target: string, value: Readonly<CValue>): void => {
  if (generic(value.ctype)) {body.line(`memcpy(${target}, ${value.expression}, (${witness(body, value.type)})->size);`);}
  else {body.line(`${target} = ${value.expression};`);}
};

type Count = "lumo_retain" | "lumo_release";
// The statements that count each reference the value in the C lvalue `place` holds once more, or give it up, under the
// Tag of the case that holds it; empty for a type that holds none.
const counting = (types: CTypeTable, type: CType, [place, count]: readonly [string, Count]): string => {
  if (type.kind === "plain") {return "";}
  if (type.kind === "record") {return type.fields.map((field) => counting(types, field.type, [`${place}.${field.name}`, count])).join("");}
  if (type.kind !== "sum") {return `${count}(${place}); `;}
  return type.fields.map((field) => {
    const inner = counting(types, field.type, [`${place}.${field.name}`, count]);
    return inner === "" ? "" : `if (*(const int *)&${place} == ${types.tag(field.tag ?? "")}) { ${inner}} `;
  }).join("");
};

// Code that knows a value's type counts its references itself; only bytes of a type parameter ask the witness.
const count = (body: Readonly<Body>, value: Readonly<CValue>, by: Count): void => {
  const statements = counting(body.types, value.ctype, [value.expression, by]).trim();
  if (statements !== "") {body.line(statements);}
};

const dropValue = (body: Readonly<Body>, value: Readonly<CValue>): void => {
  if (value.ctype.kind === "plain" || value.ctype.kind === "keyed") {return;}
  if (!generic(value.ctype)) {
    count(body, held(body, value), "lumo_release");
    return;
  }
  const table = witness(body, value.type);
  body.line(`(${table})->drop(${table}, ${addressOf(held(body, value))});`);
};

// A copy of a value its witness makes, with the references it holds counted once more.
const duplicate = (body: Readonly<Body>, value: Readonly<CValue>): CValue => {
  const copy = storage(body, value.type, "duplicate");
  const table = witness(body, value.type);
  body.line(`(${table})->dup(${table}, ${addressOf(copy)}, ${addressOf(value)});`);
  return copy;
};

// Another reference to a value: the value again, with the references it holds counted once more. Caps and keyed records
// Are counted only where a witness later drops them, which `stored` marks.
const dupValue = (body: Readonly<Body>, value: Readonly<CValue>, stored = false): CValue => {
  const { kind } = value.ctype;
  if (kind === "plain" || (kind === "keyed" && !stored)) {return value;}
  const kept = held(body, value);
  if (generic(value.ctype)) {return duplicate(body, kept);}
  count(body, kept, "lumo_retain");
  return kept;
};

// The witness fields of a record's bytes, or of case `selected` of a sum's.
const fieldTable = (body: Readonly<Body>, value: Readonly<CValue>, selected: number | undefined): string => {
  const table = witness(body, value.type);
  return selected === undefined ? `(${table})->fields` : `(${table})->fields[${selected}].witness->fields`;
};

// Field `index` of a record or of case `selected` of a sum: an lvalue, or the address of its bytes.
const fieldOf = (body: Readonly<Body>, value: Readonly<CValue>, path: { readonly index: number; readonly selected?: number }): CValue => {
  const { ctype } = value;
  const container: CField | undefined = path.selected === undefined ? undefined : ctype.fields[path.selected];
  const record = container?.type ?? ctype;
  const field = record.fields.at(path.index);
  if (field === undefined) {throw new Error(`internal error: ${ctype.key} has no field ${path.index}`);}
  if (!generic(ctype)) {return { expression: `(${value.expression})${container === undefined ? "" : `.${container.name}`}.${field.name}`, type: field.type.source, ctype: field.type };}
  const address = `((unsigned char *)${value.expression} + ${fieldTable(body, value, path.selected)}[${path.index}].offset)`;
  return { expression: generic(field.type) ? address : `(*(${field.type.native} *)${address})`, type: field.type.source, ctype: field.type };
};

// Case `field` of the sum a variable holds, a place that starts where the sum does.
const caseOf = (value: Readonly<CValue>, field: Readonly<CField>): CValue => {
  const { type } = field;
  if (!generic(value.ctype)) {return { expression: `${value.expression}.${field.name}`, type: type.source, ctype: type };}
  return { expression: generic(type) ? value.expression : `(*(${type.native} *)${value.expression})`, type: type.source, ctype: type };
};

// The number a numeral tag converts to, by a switch over the tags the value may hold.
const numeral = (body: Readonly<Body>, value: Readonly<CValue>, target: Type): CValue => {
  const { source, native } = body.types.lower(target);
  if (source.kind !== "int" && source.kind !== "float") {throw new Error(`internal error: ${typeText(source)} is not a number type`);}
  const { pointerWidth } = body.types;
  const tags = [...new Set(alternatives(body.types.declared, value.type).flatMap((item) => item.kind === "tag" ? [item.value] : []))];
  const result = storage(body, target, "numeral");
  body.line(`switch (${value.expression}) {`, ...tags.map((text) => `case ${body.types.tag(text)}: ${result.expression} = ${numberLiteral(text, source, { native, pointerWidth })}; break;`), "default: __builtin_unreachable();", "}");
  return result;
};

const stringLiteral = (body: Readonly<Body>, text: string, target: Type): CValue => {
  const name = body.types.fresh("text");
  body.define(`static LumoString ${name} = {{0}, ${Buffer.byteLength(text, "utf8")}, "${cBytes(text)}"};`);
  return { expression: `(&${name})`, type: target, ctype: body.types.lower(target) };
};

const tagOf = (type: Type): string | undefined => {
  if (type.kind === "tag") {return type.value;}
  const first = type.kind === "record" ? type.items.at(0) : undefined;
  return first?.kind === "tag" ? first.value : undefined;
};

export { addressOf, assign, caseOf, counting, dropValue, dupValue, fieldOf, generic, held, numeral, storage, stringLiteral, tagOf, witness };
export type { Body, CValue, Count };

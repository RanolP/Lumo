import type { CEmission, CScope, CValue } from "#src/target/c-block.ts";
import { checkTargetLiteral, integerRanges } from "#src/types/integers.ts";
import { field, move, storage } from "#src/target/c-values.ts";
import type { CType } from "#src/target/c-types.ts";
import type { Type } from "#src/syntax.ts";
import { adaptClosure } from "#src/target/c-closure.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { integerLiteral } from "#src/target/c-literal.ts";

// A C string literal of the text's UTF-8 bytes. Octal escapes take at most three digits, so a following digit stays a character.
const octal = 8;
const octalDigits = 3;
const cBytes = (text: string): string => [...Buffer.from(text, "utf8")].map((byte) => {
  const character = String.fromCodePoint(byte);
  return /[ -~]/u.test(character) && !String.raw`"\?`.includes(character) ? character : `\\${byte.toString(octal).padStart(octalDigits, "0")}`;
}).join("");
const stringLiteral = (text: string, scope: Readonly<CScope>): CValue => {
  const name = scope.program.fresh("text");
  scope.program.define(`static LumoString ${name} = {{0, sizeof(LumoString), NULL}, ${Buffer.byteLength(text, "utf8")}, "${cBytes(text)}"};`);
  const type = scope.program.types.lower({ kind: "name", loc: { line: 1, column: 1 }, name: "String", args: [] });
  return { expression: `&${name}`, type, constant: true };
};
const tagOf = (type: Type): string | undefined => {
  if (type.kind === "tag") {return type.value;}
  if (type.kind === "tuple") {const first = type.items.at(0); return first?.kind === "tag" ? first.value : undefined;}
  return undefined;
};
const cast = (value: CValue, target: CType, context: Readonly<CEmission>): CValue => {
  const result = storage(target, context, "cast");
  context.out.line(`${result.expression} = (${target.native})(${value.expression});`);
  return result;
};
const convertHandler = (value: CValue, target: CType, { scope, out }: Readonly<CEmission>): CValue => {
  const [result, dispose] = [storage(target, { scope, out }, "handler_conversion"), scope.program.fresh("dispose_converted_handler")] as const;
  scope.program.define(`static void ${dispose}(LumoHeader *header) { ${target.native} self = (void *)header; ${target.fields.map((member) => `lumo_release(self->${member.name});`).join(" ")} }`);
  out.line(`${result.expression} = lumo_allocate(sizeof(*${result.expression}), ${dispose});`);
  for (const [index, member] of target.fields.entries()) {
    const instance = target.source.kind === "handler" ? target.source.capabilities.at(index) : undefined;
    const sourceIndex = value.type.source.kind === "handler" ? value.type.source.capabilities.findIndex((item) => instance !== undefined && capabilityKey(scope.program.types.aliases, item) === capabilityKey(scope.program.types.aliases, instance)) : -1;
    const original = field(value, sourceIndex, { scope, out });
    out.line(`${result.expression}->${member.name} = ${original.expression};`, `lumo_retain(${original.expression});`);
  }
  out.line(`lumo_release(${value.expression});`);
  return result;
};
const opaque = (value: CValue, target: CType, context: Readonly<CEmission>): CValue => {
  const result = storage(target, context, "opaque");
  move(result, value, context);
  return result;
};
interface Conversion extends CEmission { readonly convert: (value: CValue, target: CType, context?: Readonly<CEmission>) => CValue }
const injectSum = (value: CValue, target: CType, context: Readonly<Conversion>): CValue => {
  const index = target.fields.findIndex((item) => item.tag === tagOf(value.type.source));
  if (index === -1) {throw new Error(`internal error: cannot inject ${value.type.key} into ${target.key}`);}
  const result = storage(target, context, "variant");
  const member = field(result, index, context);
  move(member, context.convert(value, member.type), context);
  return result;
};
const convertTuple = (value: CValue, target: CType, context: Readonly<Conversion>): CValue => {
  const result = storage(target, context, "converted");
  for (const [index, member] of target.fields.entries()) {const original = field(value, index, context); move(field(result, index, context), context.convert(original, member.type), context);}
  return result;
};
const numeralTags = (source: Type, scope: Readonly<CScope>): readonly string[] => {
  const type = scope.program.types.expand(source);
  if (type.kind === "tag") {return [type.value];}
  return type.kind === "union" ? type.items.flatMap((item) => numeralTags(item, scope)) : [];
};
const numeralInteger = (value: CValue, target: CType, context: Readonly<CEmission>): CValue => {
  const tags = [...new Set(numeralTags(value.type.source, context.scope))];
  if (target.source.kind === "name") {for (const text of tags) {checkTargetLiteral(BigInt(text), target.source.name, context.scope.program.types.pointerWidth);}}
  const result = storage(target, context, "numeral");
  const cases = tags.map((text) => `case ${context.scope.program.types.tag(text)}: ${result.expression} = (${target.native})${integerLiteral(BigInt(text).toString())}; break;`);
  context.out.line(`switch (${value.expression}) {`, ...cases, "default: __builtin_unreachable();", "}");
  return result;
};
const convertScalar = (value: CValue, target: CType, context: Readonly<CEmission>): CValue => {
  if (value.type.source.kind === "tag" && target.native === "LumoString *") {return stringLiteral(value.type.source.value, context.scope);}
  if (value.type.native === "int" && target.source.kind === "name" && integerRanges.has(target.source.name)) {return numeralInteger(value, target, context);}
  if (value.type.native === undefined || target.native === undefined) {return opaque(value, target, context);}
  if (target.kind === value.type.kind && ["closure", "pointer", "plain"].includes(target.kind)) {return cast(value, target, context);}
  throw new Error(`C representation conversion of ${value.type.key} to ${target.key} is undecided`);
};
const convertRepresentation = (value: CValue, target: CType, current: Readonly<Conversion>): CValue => {
  if (target.kind === "closure" && value.type.kind === "closure") {return adaptClosure(value, target, current);}
  if (target.kind === "sum" && value.type.kind !== "sum") {return injectSum(value, target, current);}
  if (target.kind === "handler" && value.type.kind === "handler") {return convertHandler(value, target, current);}
  if (target.kind === "tuple" && value.type.kind === "tuple") {return convertTuple(value, target, current);}
  return convertScalar(value, target, current);
};
export const convert = (value: CValue, target: CType, context: Readonly<CEmission>): CValue => {
  if (value.type.source.kind === "name" && value.type.source.name === "!") {context.out.line("__builtin_unreachable();"); return storage(target, context);}
  if (value.type.native === target.native && (value.type.native !== undefined || value.type.key === target.key)) {return { ...value, type: target };}
  return convertRepresentation(value, target, { ...context, convert: (original, type, inner = context) => convert(original, type, inner) });
};
export const literal = (text: string, type: CType, context: Readonly<CEmission>): CValue => {
  const source = context.scope.program.types.lower({ kind: "tag", loc: { line: 1, column: 1 }, value: text });
  const value = storage(source, context, "tag");
  context.out.line(`${value.expression} = ${context.scope.program.types.tag(text)};`);
  const converted = convert(value, type, context);
  if (converted.type.native === "int") {return converted;}
  const result = storage(type, context, "literal");
  move(result, converted, context);
  return result;
};

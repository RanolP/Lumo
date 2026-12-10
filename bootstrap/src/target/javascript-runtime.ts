import type { EffectReference, Type } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { checkTargetLiteral, integerRanges, targetInteger, targetIntegerRange } from "#src/types/integers.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { conversionRuntime } from "#runtime/convert.ts";
import { integerRuntime } from "#runtime/io.ts";
import { memoryRuntime } from "#runtime/memory.ts";

// The runtime an emitted JavaScript module's main runs on: the integer, text and memory caps the host provides.

// The items of the union an operation of a cap returns, such as Compare.compare's Ordering.
const resultItems = (program: TypedProgram, capability: string, tag: string): readonly Type[] => {
  const declared = program.declarations.find((declaration) => declaration.kind === "capabilityDeclaration" && declaration.name === capability);
  const operation = declared?.kind === "capabilityDeclaration" ? declared.entries.find((entry) => entry.tag === tag)?.type : undefined;
  const result = operation?.kind === "function" && operation.result.kind === "return" ? operation.result.value : undefined;
  const union = program.declarations.find((declaration) => declaration.kind === "typeDeclaration" && result?.kind === "name" && declaration.name === result.name);
  return union?.kind === "typeDeclaration" && union.body.kind === "union" ? union.body.items : [];
};
// The tags of the Ordering that Compare returns, in discriminant order: less, equal and greater.
const orderingTags = (program: TypedProgram): readonly string[] => {
  const tags = resultItems(program, "Compare", "compare").flatMap((item) => item.kind === "tag" ? [item.value] : []);
  return tags.toSorted((left, right) => Number(left.split("=").at(-1)) - Number(right.split("=").at(-1)));
};
// The none and some tags of the Option that Decimal.atoi returns.
const optionTags = (program: TypedProgram): readonly [string, string] => {
  const items = resultItems(program, "Decimal", "atoi");
  const none = items.find((item) => item.kind === "tag");
  const some = items.find((item) => item.kind === "tuple")?.items[0];
  return [none?.kind === "tag" ? none.value : "", some?.kind === "tag" ? some.value : ""];
};
const integerKey = (effect: EffectReference, capability: string, pointerWidth: PointerWidth): readonly (readonly [string, string, string])[] => {
  const type = effect.args?.[0];
  const range = type?.kind === "name" ? targetIntegerRange(type.name, pointerWidth) : undefined;
  return effect.capability === capability && range !== undefined ? [[capabilityKey(new Map(), effect), String(range[0]), String(range[1])]] : [];
};

const stringKey = (effect: EffectReference, capability: string): readonly string[] => {
  const type = effect.args?.[0];
  return effect.capability === capability && type?.kind === "name" && type.name === "String" ? [capabilityKey(new Map(), effect)] : [];
};

// The IntCast keys main requires, each with its target type's range, and the Decimal keys with their type's range.
const conversions = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly [readonly (readonly [string, string, string])[], readonly (readonly [string, string, string])[]] => [
  effects.flatMap((effect) => {
    const target = effect.args?.[1];
    const range = target?.kind === "name" ? targetIntegerRange(target.name, pointerWidth) : undefined;
    return effect.capability === "IntCast" && range !== undefined ? [[capabilityKey(new Map(), effect), String(range[0]), String(range[1])] as const] : [];
  }),
  effects.flatMap((effect) => integerKey(effect, "Decimal", pointerWidth)),
];

export const integerLiteral = (node: Extract<TypedComput, { readonly kind: "return" }>["value"], pointerWidth: PointerWidth): string | undefined => {
  if (node.kind !== "assertValue" || node.type.kind !== "name" || !integerRanges.has(node.type.name) || node.value.kind !== "tag" || !/^-?\d+$/u.test(node.value.value)) { return undefined; }
  checkTargetLiteral(BigInt(node.value.value), node.type.name, pointerWidth);
  return targetInteger(node.type.name, pointerWidth).endsWith("64") ? `${node.value.value}n` : node.value.value;
};

export const integerEntry = (program: TypedProgram, emitted: string, { entry, pointerWidth }: { readonly entry: string; readonly pointerWidth: PointerWidth }): string => {
  const main = program.declarations.find((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration" && declaration.name === "main");
  const instances = main?.effects.flatMap((effect) => ([["IntAdd", "+"], ["IntSub", "-"], ["IntMul", "*"], ["IntDiv", "/"], ["IntRem", "%"]] as const).flatMap(([capability, operator]) => integerKey(effect, capability, pointerWidth).map(([key, minimum, maximum]) => [key, minimum, maximum, operator] as const))) ?? [];
  const compared = main?.effects.flatMap((effect) => [...integerKey(effect, "Compare", pointerWidth).map(([key]) => [key, "integer"] as const), ...stringKey(effect, "Compare").map((key) => [key, "string"] as const)]) ?? [];
  const texts = main?.effects.flatMap((effect) => stringKey(effect, "Text")) ?? [];
  const [casts, decimals] = conversions(main?.effects ?? [], pointerWidth);
  const runtimeKeys = new Set(["Trap", "Owner", "Alloc", "AllocError", "Memory", ...texts, ...[...compared, ...casts, ...decimals, ...instances].map(([key]) => key)]);
  if (main === undefined || !main.effects.some((effect) => runtimeKeys.has(capabilityKey(new Map(), effect)))) { return ""; }
  const named = main.effects.filter((effect) => effect.name !== undefined).map((effect) => runtimeKeys.has(capabilityKey(new Map(), effect)) ? `{ ...runtime, ...conversions }[${JSON.stringify(capabilityKey(new Map(), effect))}]` : "args.shift()");
  return `const ${entry} = (capabilities, ...args) => { const runtime = (${integerRuntime.toString()})(${JSON.stringify(instances)}, ${JSON.stringify({ compared, tags: orderingTags(program), texts })}); const conversions = (${conversionRuntime.toString()})(${JSON.stringify(casts)}, ${JSON.stringify(decimals)}, ${JSON.stringify(optionTags(program))}); const Memory = (${memoryRuntime.toString()})(); return ${emitted}(() => ({ ...capabilities(), ...runtime, ...conversions, Memory }), ${[...named, "...args"].join(", ")}); };`;
};

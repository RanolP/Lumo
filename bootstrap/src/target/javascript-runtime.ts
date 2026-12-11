import type { EffectReference, Type } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import { checkTargetLiteral, integerRanges, targetInteger, targetIntegerRange } from "#src/types/integers.ts";
import { layoutSource, textSource } from "#runtime/layout.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { conversionRuntime } from "#runtime/convert.ts";
import { integerRuntime } from "#runtime/io.ts";

// The runtime an emitted JavaScript module's main runs on: the integer, text and layout caps the host provides.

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
// The tags a type's values may carry, through its unions, tuples and recursion.
const tagsIn = (type: Type): readonly string[] => {
  if (type.kind === "tag") { return [type.value]; }
  if (type.kind === "union" || type.kind === "tuple") { return type.items.flatMap((item) => tagsIn(item)); }
  return type.kind === "mu" ? tagsIn(type.body) : [];
};
// The tags of core's Option, Result and ParseIntError that IntCast and Decimal build, by their variant's name.
const conversionTags = (program: TypedProgram): Readonly<Record<string, string>> => {
  const tags = program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? tagsIn(declaration.body) : []);
  const names = ["Option.none", "Option.some", "Result.ok", "Result.err", "ParseIntError.empty", "ParseIntError.invalid_digit", "ParseIntError.pos_overflow", "ParseIntError.neg_overflow"];
  return Object.fromEntries(names.map((name) => [name, tags.find((tag) => tag.endsWith(`#${name}`)) ?? ""]));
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

// Each Layout[T] main requires, and whether T is u8, whose Regions are bytes. Its element type is keyed with the
// Program's type aliases expanded, as LIPIR keys evidence.
const layoutKeys = (program: TypedProgram, effects: readonly EffectReference[]): readonly (readonly [string, boolean])[] => {
  const aliases = new Map(program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? [[declaration.name, { parameters: declaration.parameters, body: declaration.body }] as const] : []));
  return effects.flatMap((effect) => effect.capability === "Layout" ? [[capabilityKey(aliases, effect), effect.args?.[0]?.kind === "name" && effect.args[0].name === "u8"] as const] : []);
};

export const integerLiteral = (node: Extract<TypedComput, { readonly kind: "return" }>["value"], pointerWidth: PointerWidth): string | undefined => {
  if (node.kind !== "assertValue" || node.type.kind !== "name" || !integerRanges.has(node.type.name) || node.value.kind !== "tag" || !/^-?\d+$/u.test(node.value.value)) { return undefined; }
  checkTargetLiteral(BigInt(node.value.value), node.type.name, pointerWidth);
  return targetInteger(node.type.name, pointerWidth).endsWith("64") ? `${node.value.value}n` : node.value.value;
};

export const integerEntry = (program: TypedProgram, emitted: string, { entry, main: mainName, pointerWidth }: { readonly entry: string; readonly main: string; readonly pointerWidth: PointerWidth }): string => {
  const main = program.declarations.find((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration" && declaration.name === mainName);
  const instances = main?.effects.flatMap((effect) => ([["IntAdd", "+"], ["IntSub", "-"], ["IntMul", "*"], ["IntDiv", "/"], ["IntRem", "%"]] as const).flatMap(([capability, operator]) => integerKey(effect, capability, pointerWidth).map(([key, minimum, maximum]) => [key, minimum, maximum, operator] as const))) ?? [];
  const compared = main?.effects.flatMap((effect) => [...integerKey(effect, "Compare", pointerWidth).map(([key]) => [key, "integer"] as const), ...stringKey(effect, "Compare").map((key) => [key, "string"] as const)]) ?? [];
  const texts = main?.effects.flatMap((effect) => stringKey(effect, "Text")) ?? [];
  const [casts, decimals] = conversions(main?.effects ?? [], pointerWidth);
  const layouts = layoutKeys(program, main?.effects ?? []);
  const runtimeKeys = new Set(["Trap", "Owner", "Alloc", "AllocError", ...texts, ...[...compared, ...casts, ...decimals, ...instances, ...layouts].map(([key]) => key)]);
  if (main === undefined || !main.effects.some((effect) => runtimeKeys.has(capabilityKey(new Map(), effect)))) { return ""; }
  return `const ${entry} = (capabilities, ...args) => { const runtime = (${integerRuntime.toString()})(${JSON.stringify(instances)}, ${JSON.stringify({ compared, tags: orderingTags(program) })}); const conversions = (${conversionRuntime.toString()})(${JSON.stringify(casts)}, ${JSON.stringify(decimals)}, ${JSON.stringify(conversionTags(program))}); const layouts = Object.fromEntries(${JSON.stringify(layouts)}.map(([key, bytes]) => [key, ${layoutSource}(bytes)])); const texts = Object.fromEntries(${JSON.stringify(texts)}.map((key) => [key, ${textSource}(${String(targetInteger("usize", pointerWidth).endsWith("64"))})])); return ${emitted}(() => ({ ...capabilities(), ...runtime, ...conversions, ...layouts, ...texts }), ${[...main.effects.filter((effect) => effect.name !== undefined).map((effect) => runtimeKeys.has(capabilityKey(new Map(), effect)) ? `{ ...runtime, ...conversions, ...layouts, ...texts }[${JSON.stringify(capabilityKey(new Map(), effect))}]` : "args.shift()"), "...args"].join(", ")}); };`;
};

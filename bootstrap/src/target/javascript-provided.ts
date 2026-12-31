import type { EffectReference, Type } from "#src/syntax.ts";
import { floatCaps, isFloatName } from "#src/types/floats.ts";
import { unitValue, variantPath } from "#src/types/variant-tags.ts";
import type { Annotation } from "#src/target/javascript-types.ts";
import type { Instance } from "#runtime/float.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { targetIntegerRange } from "#src/types/integers.ts";

// What the JavaScript host's number and text caps are made with: core's variants, and the instances a module requires.

// The items of the union an operation of a cap returns, such as Compare.compare's Ordering.
const resultItems = (program: TypedProgram, capability: string, tag: string): readonly Type[] => {
  const declared = program.declarations.find((declaration) => declaration.kind === "capabilityDeclaration" && declaration.name === capability);
  const operation = declared?.kind === "capabilityDeclaration" ? declared.entries.find((entry) => entry.tag === tag)?.type : undefined;
  const result = operation?.kind === "function" && operation.result.kind === "return" ? operation.result.value : undefined;
  const union = program.declarations.find((declaration) => declaration.kind === "typeDeclaration" && result?.kind === "name" && declaration.name === result.name);
  return union?.kind === "typeDeclaration" && union.body.kind === "union" ? union.body.items : [];
};
// The values of the Ordering that Compare returns, in discriminant order: less, equal and greater.
const orderings = (program: TypedProgram): readonly (string | number | boolean)[] => {
  const tags = resultItems(program, "Compare", "compare").flatMap((item) => item.kind === "tag" ? [item.value] : []);
  return tags.toSorted((left, right) => Number(left.split("=").at(-1)) - Number(right.split("=").at(-1))).map((tag) => unitValue(tag));
};
// The tags a type's values may carry, through its unions, tuples and recursion.
const tagsIn = (type: Type): readonly string[] => {
  if (type.kind === "tag") { return [type.value]; }
  if (type.kind === "union" || type.kind === "tuple") { return type.items.flatMap((item) => tagsIn(item)); }
  return type.kind === "mu" ? tagsIn(type.body) : [];
};
// The core variants a runtime cap gives, by their paths: those without fields, and those built from one.
interface Variants { readonly units: readonly string[]; readonly built: readonly string[] }
const castVariants: Variants = { units: ["Option.none"], built: ["Option.some"] };
const floatVariants: Variants = { units: ["Option.none", "Ordering.less", "Ordering.equal", "Ordering.greater", "ParseFloatError.empty", "ParseFloatError.invalid", "ParseFloatError.pos_overflow", "ParseFloatError.neg_overflow"], built: ["Option.some", "Result.ok", "Result.err"] };
const decimalVariants: Variants = { units: ["ParseIntError.empty", "ParseIntError.invalid_digit", "ParseIntError.pos_overflow", "ParseIntError.neg_overflow"], built: ["Result.ok", "Result.err"] };

// Those variants as the module builds them, each by a function: of its field, or of nothing for one without fields.
const variantValues = (program: TypedProgram, variants: readonly Variants[], { layout, annotate }: { readonly layout: Readonly<JavaScriptLayout>; readonly annotate: Annotation }): string => {
  const tags = program.declarations.flatMap((declaration) => declaration.kind === "typeDeclaration" ? tagsIn(declaration.body) : []);
  const find = (name: string): string | undefined => tags.find((tag) => variantPath(tag).endsWith(`#${name}`));
  const units = variants.flatMap(({ units: names }) => names).map((name) => {
    const tag = find(name);
    return `${JSON.stringify(name)}: () => ${tag === undefined ? JSON.stringify(name) : layout.value(tag)}`;
  });
  const built = variants.flatMap(({ built: names }) => names).map((name) => {
    const tag = find(name);
    const code = tag === undefined ? `({ ${name.split(".")[1]}: { 0: $ltir_field } })` : layout.record(tag, ["", "$ltir_field"]);
    return `${JSON.stringify(name)}: ($ltir_field${annotate(() => ": unknown")}) => ${code}`;
  });
  return `{ ${[...units, ...built].join(", ")} }`;
};
const integerKey = (effect: EffectReference, capability: string, pointerWidth: PointerWidth): readonly (readonly [string, string, string])[] => {
  const type = effect.args?.[0];
  const range = type?.kind === "name" ? targetIntegerRange(type.name, pointerWidth) : undefined;
  return effect.capability === capability && range !== undefined ? [[evidenceName(new Map(), effect), String(range[0]), String(range[1])]] : [];
};

const stringKey = (effect: EffectReference, capability: string): readonly string[] => {
  const type = effect.args?.[0];
  return effect.capability === capability && type?.kind === "name" && type.name === "String" ? [evidenceName(new Map(), effect)] : [];
};

// The IntCast keys main requires, each with its target type's range, and the Decimal keys with their type's range.
const conversions = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly [readonly (readonly [string, string, string])[], readonly (readonly [string, string, string])[]] => [
  effects.flatMap((effect) => {
    const target = effect.args?.[1];
    const range = target?.kind === "name" ? targetIntegerRange(target.name, pointerWidth) : undefined;
    return effect.capability === "IntCast" && range !== undefined ? [[evidenceName(new Map(), effect), String(range[0]), String(range[1])] as const] : [];
  }),
  effects.flatMap((effect) => integerKey(effect, "Decimal", pointerWidth)),
];

const integerInstances = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly (readonly [string, string, string, string])[] => effects.flatMap((effect) => ([["IntAdd", "+"], ["IntSub", "-"], ["IntMul", "*"], ["IntDiv", "/"], ["IntRem", "%"]] as const).flatMap(([capability, operator]) => integerKey(effect, capability, pointerWidth).map(([key, minimum, maximum]) => [key, minimum, maximum, operator] as const)));

/**
 * The float caps at number types among the ones a module requires, as its runtime takes them. Their first type argument is
 * their Self.
 * @param {readonly EffectReference[]} effects What the module requires.
 * @param {PointerWidth} pointerWidth The target's width of usize and isize.
 * @returns {readonly Instance[]} The instances.
 */
const floatInstances = (effects: readonly EffectReference[], pointerWidth: PointerWidth): readonly Instance[] => effects.flatMap((effect) => {
  const [self, other = ""] = (effect.args ?? []).map((type) => type.kind === "name" ? type.name : "");
  const range = targetIntegerRange(other, pointerWidth);
  // A cap at a type parameter is the caller's to give.
  const known = (name: string): boolean => isFloatName(name) || targetIntegerRange(name, pointerWidth) !== undefined;
  if (!floatCaps.has(effect.capability) || !known(self) || (other !== "" && !known(other))) { return []; }
  return [{ key: evidenceName(new Map(), effect), cap: effect.capability, self, other, minimum: String(range?.[0] ?? ""), maximum: String(range?.[1] ?? "") }];
});

export { castVariants, conversions, decimalVariants, floatInstances, floatVariants, integerInstances, integerKey, orderings, stringKey, variantValues };

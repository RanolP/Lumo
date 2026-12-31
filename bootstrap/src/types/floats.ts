import { formatOf, fromBits, partsOf, readFloat, toBits, writeFloat } from "#runtime/float.ts";

// The float types: IEEE 754's binary32 and binary64. Nothing converts between them unasked. Runtime/float.ts has the
// Formats and the rounding, which the compiler reads literals with.
type FloatName = "f32" | "f64";
// The type of a real literal nothing else fixes. No build config changes it, since the same source would then compute
// Other values.
const defaultFloat: FloatName = "f64";
const isFloatName = (name: string): name is FloatName => name === "f32" || name === "f64";
// The unsigned integer as wide as the type, which holds its bits.
const bitsInteger = (name: string): string => `u${name.slice(1)}`;

/**
 * A decimal's value in a float type, the exact number rounded once.
 * @param {string} text The decimal, such as `-1.5e-3`.
 * @param {FloatName} name The type.
 * @returns {number | undefined} The value, or undefined past the type's largest value.
 */
const nearestDecimal = (text: string, name: FloatName): number | undefined => {
  const value = readFloat(name, text);
  return typeof value === "string" ? undefined : value;
};

// A finite float's LTIR tag is the shortest text of its value as an f64, which holds every float type's values, with a
// `.` or an `e` (ltir.typ). So one value has one tag, whatever the source wrote, and every reader gets the value itself.
const floatTag = (value: number): string => writeFloat("f64", value);
// The value a tag stands for in a float type, or undefined when it is no tag of that type.
const taggedFloat = (tag: string, name: string): number | undefined => {
  const value = Number(tag);
  return isFloatName(name) && Number.isFinite(value) && floatTag(value) === tag && fromBits(name, toBits(name, Math.abs(value))) === Math.abs(value) ? value : undefined;
};

/**
 * A float as a C literal, in hexadecimal, which no compiler rounds.
 * @param {string} tag The value's tag.
 * @param {string} name The float type.
 * @returns {string} The literal.
 */
const cFloat = (tag: string, name: string): string => {
  const value = taggedFloat(tag, name);
  if (value === undefined) { throw new Error(`internal error: ${tag} is not a value of ${name}`); }
  const [mantissa, exponent] = partsOf(toBits(name, Math.abs(value)), formatOf(name));
  const hexadecimal = 16;
  return `${tag.startsWith("-") ? "-" : ""}0x${mantissa.toString(hexadecimal)}p${exponent}${name === "f32" ? "f" : ""}`;
};

// Whether a float type holds every integer of a range: it holds those up to 2^precision.
const holdsRange = (name: string, [low, high]: readonly [bigint, bigint]): boolean => {
  const two = 2n;
  const limit = two ** formatOf(name).precision;
  return low >= -limit && high <= limit;
};

// Whether a float type holds every value of another.
const holdsFloat = (name: string, other: string): boolean => formatOf(name).precision >= formatOf(other).precision;

// The caps of core's float.lumo at one float type alone, and those a conversion to another type performs.
const typeCaps = ["FloatAdd", "FloatSub", "FloatMul", "FloatDiv", "FloatRem", "FloatSqrt", "FloatFused", "FloatWhole", "FloatCompare"] as const;
const floatCaps: ReadonlySet<string> = new Set([...typeCaps, "FloatBits", "FloatNearest", "FloatExact", "FloatText"]);

interface FloatEffect { readonly capability: string; readonly args: readonly string[] }
// The implicit float caps at one float type: the arithmetic, and the conversions between it and every other number type.
const floatEffects = (name: string, { integers, floats }: { readonly integers: readonly string[]; readonly floats: readonly string[] }): readonly FloatEffect[] => [
  ...typeCaps.map((capability) => ({ capability, args: [name] })),
  { capability: "FloatBits", args: [name, bitsInteger(name)] },
  ...[...integers, ...floats].flatMap((source) => source === name ? [] : [{ capability: "FloatNearest", args: [source, name] }, { capability: "FloatExact", args: [source, name] }]),
  ...integers.map((target) => ({ capability: "FloatExact", args: [name, target] })),
];

export { bitsInteger, cFloat, defaultFloat, floatCaps, floatEffects, floatTag, holdsFloat, holdsRange, isFloatName, nearestDecimal, taggedFloat };
export type { FloatEffect, FloatName };

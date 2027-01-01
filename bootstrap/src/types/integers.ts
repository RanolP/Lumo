import { CompileError } from "#src/compile-error.ts";
import { isFloatName } from "#src/types/floats.ts";
import { isTargetType } from "#src/types/target-types.ts";

const zero = 0n;
const u64Maximum = 18_446_744_073_709_551_615n;
const i64Minimum = -9_223_372_036_854_775_808n;
const i64Maximum = 9_223_372_036_854_775_807n;
const narrowPointerWidth = 32;
const javascriptPointerWidth = 53;
const widePointerWidth = 64;
const one = 1n;
const two = 2n;
// The largest magnitude a JavaScript number holds with every integer below it exact: Number.MAX_SAFE_INTEGER.
const exactNumberMaximum = 9_007_199_254_740_991n;

// Block is memory an allocator gave: an address and a length the program cannot read.
const builtinNames: ReadonlySet<string> = new Set(["String", "Block", "!"]);

// The range of uN or iN for any width N, two's complement for iN.
const widthRange = (name: string): readonly [bigint, bigint] | undefined => {
  if (!/^[ui][1-9][0-9]*$/u.test(name)) {return undefined;}
  const width = BigInt(name.slice(1));
  return name.startsWith("u") ? [zero, two ** width - one] : [-(two ** (width - one)), two ** (width - one) - one];
};

// LTIR does not fix the width of usize and isize, so they take the widest range any target gives them; a target narrower
// Than that rejects literals outside its own range when it emits them.
const sizeRanges: ReadonlyMap<string, readonly [bigint, bigint]> = new Map([["usize", [zero, u64Maximum]], ["isize", [i64Minimum, i64Maximum]]]);

// The range of an integer type: uN or iN for any width N, usize or isize. Any other name is not an integer type.
export const integerRange = (name: string): readonly [bigint, bigint] | undefined => sizeRanges.get(name) ?? widthRange(name);
export const isIntegerName = (name: string): boolean => integerRange(name) !== undefined;

export const integerTag = (value: string): bigint | undefined => /^(?:0|-?[1-9][0-9]*)$/u.test(value) ? BigInt(value) : undefined;

// The width a target gives usize and isize. JavaScript has no addresses, so its width is that of the largest integers a
// Number holds exactly; C takes the platform's.
export type PointerWidth = typeof narrowPointerWidth | typeof javascriptPointerWidth | typeof widePointerWidth;
export type CPointerWidth = Exclude<PointerWidth, typeof javascriptPointerWidth>;
export const defaultPointerWidth: CPointerWidth = widePointerWidth;
export const defaultJavaScriptPointerWidth: PointerWidth = javascriptPointerWidth;

// The fixed-width integer a target represents an LTIR integer type with.
export const targetInteger = (name: string, pointerWidth: PointerWidth): string => {
  if (name === "usize") {return `u${pointerWidth}`;}
  if (name === "isize") {return `i${pointerWidth}`;}
  return name;
};

export const targetIntegerRange = (name: string, pointerWidth: PointerWidth): readonly [bigint, bigint] | undefined => widthRange(targetInteger(name, pointerWidth));

// JavaScript represents an integer type as a number when every value of it and every overflow past it stays exact or
// Rounds outside the range, so the range check of a number result is exact; any other integer type is a bigint.
export const representsAsNumber = (name: string, pointerWidth: PointerWidth): boolean => {
  const range = targetIntegerRange(name, pointerWidth);
  return range !== undefined && range[0] >= -exactNumberMaximum && range[1] <= exactNumberMaximum;
};

// A target emits an integer literal only when it fits the integer's width on that target.
export const checkTargetLiteral = (value: bigint, name: string, pointerWidth: PointerWidth): void => {
  const range = targetIntegerRange(name, pointerWidth);
  if (range !== undefined && (value < range[0] || value > range[1])) {throw new CompileError(`integer literal ${value} does not fit ${name} on a ${pointerWidth}-bit target`);}
};

export const isBuiltinTypeName = (name: string): boolean => builtinNames.has(name) || isTargetType(name) || isIntegerName(name) || isFloatName(name);

/**
 * The integer C holds a tag as: a tag that ends in `=` and a decimal integer, as in `m#Ordering.less=-1`, or a variant's
 * that ends in `~` and one, as in `m#Kind.word~0`. Other tags, number tags such as `1` included, have none.
 * @param {string} tag The tag's spelling.
 * @returns {bigint | undefined} The integer, or undefined.
 */
export const tagDiscriminant = (tag: string): bigint | undefined => {
  const value = /(?:[^=]=|#[^.=~#]+\.[^.=~#]+~)(?<value>-?[0-9]+)$/u.exec(tag)?.groups?.value;
  return value === undefined ? undefined : BigInt(value);
};

// A discriminant fits i32, which a C enum also holds.
export const discriminantFits = (value: bigint): boolean => {
  const range = integerRange("i32");
  return range !== undefined && value >= range[0] && value <= range[1];
};

// Every pair of distinct integer types among names, source first: the IntCast instances a program may require of them.
export const integerCasts = (names: readonly string[]): readonly (readonly [string, string])[] => names.flatMap((source) => names.filter((target) => target !== source).map((target) => [source, target] as const));

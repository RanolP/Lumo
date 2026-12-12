const zero = 0n;
const u8Maximum = 255n;
const u16Maximum = 65_535n;
const u32Maximum = 4_294_967_295n;
const u64Maximum = 18_446_744_073_709_551_615n;
const i8Minimum = -128n;
const i8Maximum = 127n;
const i16Minimum = -32_768n;
const i16Maximum = 32_767n;
const i32Minimum = -2_147_483_648n;
const i32Maximum = 2_147_483_647n;
const i64Minimum = -9_223_372_036_854_775_808n;
const i64Maximum = 9_223_372_036_854_775_807n;
const narrowPointerWidth = 32;
const javascriptPointerWidth = 53;
const widePointerWidth = 64;
const one = 1n;
const two = 2n;
// The largest magnitude a JavaScript number holds with every integer below it exact: Number.MAX_SAFE_INTEGER.
const exactNumberMaximum = 9_007_199_254_740_991n;

// The range of uN or iN for any width N, two's complement for iN.
const widthRange = (name: string): readonly [bigint, bigint] | undefined => {
  if (!/^[ui][1-9][0-9]*$/u.test(name)) {return undefined;}
  const width = BigInt(name.slice(1));
  return name.startsWith("u") ? [zero, two ** width - one] : [-(two ** (width - one)), two ** (width - one) - one];
};

export const integerRanges: ReadonlyMap<string, readonly [bigint, bigint]> = new Map([
  ["u8", [zero, u8Maximum]],
  ["u16", [zero, u16Maximum]],
  ["u32", [zero, u32Maximum]],
  ["u64", [zero, u64Maximum]],
  ["i8", [i8Minimum, i8Maximum]],
  ["i16", [i16Minimum, i16Maximum]],
  ["i32", [i32Minimum, i32Maximum]],
  ["i64", [i64Minimum, i64Maximum]],
  // LTIR does not fix the width of usize and isize, so they take the widest range any target gives them; a target narrower than that rejects literals outside its own range when it emits them.
  ["usize", [zero, u64Maximum]],
  ["isize", [i64Minimum, i64Maximum]],
]);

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
  if (range !== undefined && (value < range[0] || value > range[1])) {throw new Error(`integer literal ${value} does not fit ${name} on a ${pointerWidth}-bit target`);}
};

// Block is memory an allocator gave: an address and a length the program cannot read. Region is a cell that owns one.
export const builtinTypeNames: ReadonlySet<string> = new Set(["String", "Block", "Region", "!", ...integerRanges.keys()]);

/**
 * The integer a tag stands for outside the program: a tag spelled with `=` and a decimal integer at its end, as in
 * `m#Ordering.less=-1`. Other tags, number tags such as `1` included, have none.
 * @param {string} tag The tag's spelling.
 * @returns {bigint | undefined} The integer, or undefined.
 */
export const tagDiscriminant = (tag: string): bigint | undefined => {
  const value = /[^=]=(?<value>-?[0-9]+)$/u.exec(tag)?.groups?.value;
  return value === undefined ? undefined : BigInt(value);
};

// A discriminant fits i32, which a C enum also holds.
export const discriminantFits = (value: bigint): boolean => {
  const range = integerRanges.get("i32");
  return range !== undefined && value >= range[0] && value <= range[1];
};

// Every pair of distinct integer types, source first: the IntCast instances the runtime provides.
export const integerCasts: readonly (readonly [string, string])[] = [...integerRanges.keys()].flatMap((source) => [...integerRanges.keys()].filter((target) => target !== source).map((target) => [source, target] as const));

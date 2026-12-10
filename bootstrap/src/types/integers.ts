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
const widePointerWidth = 64;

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

export type PointerWidth = typeof narrowPointerWidth | typeof widePointerWidth;
export const defaultPointerWidth: PointerWidth = widePointerWidth;

// The fixed-width integer a target represents an LTIR integer type with.
export const targetInteger = (name: string, pointerWidth: PointerWidth): string => {
  if (name === "usize") {return pointerWidth === narrowPointerWidth ? "u32" : "u64";}
  if (name === "isize") {return pointerWidth === narrowPointerWidth ? "i32" : "i64";}
  return name;
};

export const targetIntegerRange = (name: string, pointerWidth: PointerWidth): readonly [bigint, bigint] | undefined => integerRanges.get(targetInteger(name, pointerWidth));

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

// The integer pairs whose source type's values all fit the target type on every target, as Rust's integer From impls
// Give them: usize and isize may be as narrow as 16 bits. core's From impls perform Widen on these pairs only.
export const widenings: readonly (readonly [string, string])[] = [
  ["u8", "u16"], ["u8", "u32"], ["u8", "u64"], ["u8", "usize"], ["u8", "i16"], ["u8", "i32"], ["u8", "i64"], ["u8", "isize"],
  ["u16", "u32"], ["u16", "u64"], ["u16", "usize"], ["u16", "i32"], ["u16", "i64"], ["u32", "u64"], ["u32", "i64"],
  ["i8", "i16"], ["i8", "i32"], ["i8", "i64"], ["i8", "isize"], ["i16", "i32"], ["i16", "i64"], ["i16", "isize"], ["i32", "i64"],
];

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

export const builtinTypeNames: ReadonlySet<string> = new Set(["String", "!", ...integerRanges.keys()]);

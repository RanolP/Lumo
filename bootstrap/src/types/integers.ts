import type { Type } from "#src/syntax.ts";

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

export const integerRanges: ReadonlyMap<string, readonly [bigint, bigint]> = new Map([
  ["u8", [zero, u8Maximum]],
  ["u16", [zero, u16Maximum]],
  ["u32", [zero, u32Maximum]],
  ["u64", [zero, u64Maximum]],
  ["i8", [i8Minimum, i8Maximum]],
  ["i16", [i16Minimum, i16Maximum]],
  ["i32", [i32Minimum, i32Maximum]],
  ["i64", [i64Minimum, i64Maximum]],
  ["usize", [zero, u64Maximum]],
  ["isize", [i64Minimum, i64Maximum]],
]);

export const integerAlias = (type: Pick<Extract<Type, { readonly kind: "name" }>, "name" | "integerAlias">): string => {
  if (type.name === "usize") {return type.integerAlias ?? "u64";}
  if (type.name === "isize") {return type.integerAlias ?? "i64";}
  return type.name;
};

export const builtinTypeNames: ReadonlySet<string> = new Set(["String", "!", ...integerRanges.keys()]);

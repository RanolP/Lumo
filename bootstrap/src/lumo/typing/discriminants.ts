import type { Variant } from "#src/lumo/syntax.ts";
import { discriminantFits } from "#src/types/integers.ts";
import { fail } from "#src/lumo/typing/types.ts";

const discriminantStep = 1n;
// One variant's discriminant, or the one after the variant before it. Only an enum whose variants have no fields takes
// Discriminants; they are distinct and fit i32, which a C enum also holds.
const discriminantOf = (variant: Variant, next: bigint, seen: Readonly<Map<bigint, string>>): bigint => {
  if (variant.fields.kind !== "unitFields") { return fail(variant.loc, "only an enum whose variants have no fields takes discriminants"); }
  const value = variant.discriminant?.value ?? next;
  const loc = variant.discriminant?.loc ?? variant.loc;
  const earlier = seen.get(value);
  if (!discriminantFits(value) || earlier !== undefined) { fail(loc, earlier === undefined ? `discriminant ${value} does not fit i32` : `discriminant ${value} is already ${earlier}'s`); }
  seen.set(value, variant.name);
  return value;
};
// Rust's rule: once any variant writes a discriminant, every variant has one, the first 0 unless written. An enum that
// Writes none has none, so its tags keep their plain names.
export const discriminants = (variants: readonly Variant[]): readonly bigint[] => {
  if (variants.every((variant) => variant.discriminant === undefined)) { return []; }
  const seen = new Map<bigint, string>();
  let next = 0n;
  return variants.map((variant) => {
    const value = discriminantOf(variant, next, seen);
    next = value + discriminantStep;
    return value;
  });
};

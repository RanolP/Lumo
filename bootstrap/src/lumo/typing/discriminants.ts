import type { DiscriminantValue, Variant } from "#src/lumo/syntax.ts";
import { discriminantFits } from "#src/types/integers.ts";
import { fail } from "#src/lumo/typing/types.ts";

const discriminantStep = 1n;
const fieldsMessage = "only an enum whose variants have no fields takes discriminants";

const spelled = (value: DiscriminantValue): string => typeof value === "string" ? JSON.stringify(value) : String(value);
const kindOf = (value: DiscriminantValue): string => {
  if (typeof value === "string") { return "strings"; }
  return typeof value === "boolean" ? "booleans" : "integers";
};

// Records a variant's value, which is of the enum's one kind and stands for no other variant.
const claim = (variant: Variant, value: DiscriminantValue, { kind, seen }: { readonly kind: string; readonly seen: Readonly<Map<DiscriminantValue, string>> }): void => {
  const loc = variant.discriminant?.loc ?? variant.loc;
  if (kindOf(value) !== kind) { fail(loc, `the discriminants of one enum are all of one kind, not ${kind} and ${kindOf(value)}`); }
  const earlier = seen.get(value);
  if (earlier !== undefined) { fail(loc, `discriminant ${spelled(value)} is already ${earlier}'s`); }
  seen.set(value, variant.name);
};

// Integers follow Rust's rule: the first is 0 unless written, and each other one unwritten is one past the one before.
// They fit i32, which a C enum also holds.
const integers = (variants: readonly Variant[]): readonly DiscriminantValue[] => {
  const seen = new Map<DiscriminantValue, string>();
  let next = 0n;
  return variants.map((variant) => {
    const value = variant.discriminant?.value ?? next;
    claim(variant, value, { kind: kindOf(next), seen });
    if (typeof value === "bigint") {
      if (!discriminantFits(value)) { fail(variant.discriminant?.loc ?? variant.loc, `discriminant ${value} does not fit i32`); }
      next = value + discriminantStep;
    }
    return value;
  });
};

// Booleans and strings have no next value, so every variant writes one.
const written = (variants: readonly Variant[], kind: string): readonly DiscriminantValue[] => {
  const seen = new Map<DiscriminantValue, string>();
  return variants.map((variant) => {
    const value = variant.discriminant?.value ?? fail(variant.loc, `every variant of an enum whose discriminants are ${kind} writes one`);
    claim(variant, value, { kind, seen });
    return value;
  });
};

// Only an enum whose variants have no fields takes discriminants, and its values are distinct. An enum that writes none
// Has none, so its tags keep their plain names; once any variant writes one, every variant has one.
export const discriminants = (variants: readonly Variant[]): readonly DiscriminantValue[] => {
  const first = variants.find((variant) => variant.discriminant !== undefined)?.discriminant;
  if (first === undefined) { return []; }
  const fielded = variants.find((variant) => variant.fields.kind !== "unitFields");
  if (fielded !== undefined) { return fail(fielded.loc, fieldsMessage); }
  return typeof first.value === "bigint" ? integers(variants) : written(variants, kindOf(first.value));
};

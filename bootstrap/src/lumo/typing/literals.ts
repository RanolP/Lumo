import type { FloatType, IntegerType } from "#src/lumo/typing/types.ts";
import { floatTag, nearestDecimal } from "#src/types/floats.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { fail } from "#src/lumo/typing/types.ts";
import { integerRange } from "#src/types/integers.ts";

// The values number literals write.

// A number literal's text without its suffix and `_`s.
const digitsOf = (text: string): string => text.replace(/(?:[ui](?:[1-9][0-9]*|size)|f(?:32|64))$/u, "").replaceAll("_", "");
const integerValue = (text: string): bigint => BigInt(digitsOf(text));

// Fails unless an integer type holds the value.
const checkInteger = (value: bigint, { name }: Readonly<IntegerType>, loc: Loc): void => {
  const range = integerRange(name);
  if (range !== undefined && (value < range[0] || value > range[1])) { fail(loc, `${value} does not fit ${name}`); }
};

/**
 * The LTIR tag of a number literal of a float type. A real literal is rounded to the type here, once, and past its
 * largest value is an error; an integer literal has to be one of the type's values.
 * @param {string} written The literal's text.
 * @param {FloatType} type Its type.
 * @param {Loc} loc Where it is.
 * @returns {string} The tag.
 */
const floatLiteralTag = (written: string, { name }: Readonly<FloatType>, loc: Loc): string => {
  const text = digitsOf(written);
  const value = nearestDecimal(text, name);
  if (value === undefined) { return fail(loc, `${text} does not fit ${name}`); }
  if (/^-?[0-9]+$/u.test(text) && BigInt(value) !== BigInt(text)) { return fail(loc, `${text} is not a value of ${name}; write ${text}.0 to round it`); }
  return floatTag(value);
};

export { checkInteger, floatLiteralTag, integerValue };

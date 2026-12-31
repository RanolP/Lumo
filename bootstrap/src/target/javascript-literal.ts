import { checkTargetLiteral, representsAsNumber } from "#src/types/integers.ts";
import type { PointerWidth } from "#src/types/integers.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { taggedFloat } from "#src/types/floats.ts";

/**
 * A number tag as a JavaScript literal. A float's tag is one already, which JavaScript reads as the value itself.
 * @param {string} tag The tag.
 * @param {string} type The number type that holds it.
 * @param {PointerWidth} pointerWidth The target's width of usize and isize.
 * @returns {string} The literal.
 */
const numberLiteral = (tag: string, type: string, pointerWidth: PointerWidth): string => {
  if (taggedFloat(tag, type) !== undefined) { return tag.startsWith("-") ? `(${tag})` : tag; }
  const value = BigInt(tag);
  checkTargetLiteral(value, type, pointerWidth);
  return `${value}${representsAsNumber(type, pointerWidth) ? "" : "n"}`;
};

// The JavaScript function that makes a number tag, or a number of another representation, the type's representation.
const numberFunction = (type: Extract<Type, { readonly kind: "int" | "float" }>, pointerWidth: PointerWidth): "Number" | "BigInt" => type.kind === "float" || representsAsNumber(type.name, pointerWidth) ? "Number" : "BigInt";

export { numberFunction, numberLiteral };

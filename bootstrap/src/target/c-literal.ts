import type { PointerWidth } from "#src/types/integers.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { cFloat } from "#src/types/floats.ts";
import { checkTargetLiteral } from "#src/types/integers.ts";

const integerLiteral = (text: string): string => {
  if (text === "-9223372036854775808") {return "(-INT64_C(9223372036854775807) - 1)";}
  return text.startsWith("-") ? `(-INT64_C(${text.slice(1)}))` : `UINT64_C(${text})`;
};

type NumberType = Extract<Type, { readonly kind: "int" | "float" }>;

/**
 * A number tag as a C expression of the type that holds it.
 * @param {string} tag The tag.
 * @param {NumberType} type The type.
 * @param {{ readonly native: string | undefined; readonly pointerWidth: PointerWidth }} target The type's C type, and the target's width of usize and isize.
 * @returns {string} The expression.
 */
const numberLiteral = (tag: string, type: NumberType, { native, pointerWidth }: { readonly native: string | undefined; readonly pointerWidth: PointerWidth }): string => {
  if (type.kind === "float") {return cFloat(tag, type.name);}
  checkTargetLiteral(BigInt(tag), type.name, pointerWidth);
  return `(${native})${integerLiteral(BigInt(tag).toString())}`;
};

export { integerLiteral, numberLiteral };

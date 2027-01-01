import { CompileError } from "#src/compile-error.ts";
import { integerRange } from "#src/types/integers.ts";

// How C holds an integer type of any width: uN and iN in the narrowest of C's exact-width integers that has N bits,
// Usize and isize in size_t and ptrdiff_t. A value of a type narrower than its container stays within the type's range,
// So arithmetic checks that range, not the container's.

// The widths of C's exact-width integers.
const int8Width = 8;
const int16Width = 16;
const int32Width = 32;
const int64Width = 64;
const containerWidths: readonly number[] = [int8Width, int16Width, int32Width, int64Width];
const sizeNatives: ReadonlyMap<string, string> = new Map([["usize", "size_t"], ["isize", "ptrdiff_t"]]);
const widthOf = (name: string): number => Number(name.slice(1));
const containerOf = (name: string): number | undefined => containerWidths.find((width) => width >= widthOf(name));

/**
 * The C type that holds an integer type.
 * @param {string} name An integer type: uN, iN, usize or isize.
 * @returns {string} Its C type, such as int8_t for i7.
 */
export const cInteger = (name: string): string => {
  const size = sizeNatives.get(name);
  if (size !== undefined) { return size; }
  const container = containerOf(name);
  if (integerRange(name) === undefined) { throw new CompileError(`C representation of ${name} is undecided: it is not an integer type`); }
  if (container === undefined) { throw new CompileError(`C representation of ${name} is undecided: widths above 64 are not supported`); }
  return `${name.startsWith("u") ? "u" : ""}int${container}_t`;
};

// The integer type whose runtime witness describes a type's container: i8 for i7.
export const containerType = (name: string): string => sizeNatives.has(name) ? name : `${name.slice(0, 1)}${containerOf(name) ?? widthOf(name)}`;

// Whether a type has fewer bits than the C type that holds it, as i7 in int8_t.
export const isNarrow = (name: string): boolean => !sizeNatives.has(name) && containerOf(name) !== widthOf(name);

// The C condition that `variable`, of a narrow type's container, lies outside the type's range; "0" for any other type.
export const outsideRange = (name: string, variable: string): string => {
  const range = integerRange(name);
  if (!isNarrow(name) || range === undefined) { return "0"; }
  const [minimum, maximum] = range;
  return name.startsWith("u") ? `${variable} > ${maximum}u` : `(${variable} < ${minimum} || ${variable} > ${maximum})`;
};

// The C expression of an integer type's largest value: a <stdint.h> macro for a type as wide as its container.
export const maximumC = (name: string): string => {
  const native = cInteger(name);
  if (isNarrow(name)) { return `${integerRange(name)?.[1] ?? 0}`; }
  return ({ size_t: "SIZE_MAX", ptrdiff_t: "PTRDIFF_MAX" } as Readonly<Record<string, string>>)[native] ?? native.replace(/_t$/u, "_MAX").toUpperCase();
};

/**
 * A C expression of `value`, already converted to a narrow type's container, wrapped to the type's width as Rust's `as`
 * Does: the low bits for uN, sign-extended for iN. A type as wide as its container needs no wrapping.
 * @param {string} name The target integer type.
 * @param {string} value The C expression of the converted value.
 * @returns {string} The wrapped C expression.
 */
export const wrapC = (name: string, value: string): string => {
  if (!isNarrow(name)) { return value; }
  const native = cInteger(name);
  const shift = `${containerOf(name) ?? 0} - ${widthOf(name)}`;
  return name.startsWith("u") ? `(${native})(${value} & (((${native})1 << ${widthOf(name)}) - 1))` : `(${native})((${native})((u${native})${value} << (${shift})) >> (${shift}))`;
};

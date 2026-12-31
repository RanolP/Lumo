import { cell, errorValue, keyOf, nativeOf, optionOutput, resultOf, returnText, setCase, slot } from "#src/target/c-provided.ts";
import { maximumC, wrapC } from "#src/target/c-width.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import { hasCap } from "#src/target/c-program.ts";
import { integerCasts } from "#src/types/integers.ts";
import { returnC } from "#src/target/c-types.ts";

// The C runtime's IntCast, C conversions, and its Decimal, whose itoa allocates the String as Text's concat does.

// Cast converts as C does, which GCC and Clang define as Rust's `as`: the value modulo the target's size. Try_cast keeps
// The value when converting back gives it again with the same sign. A narrow target, as i7, keeps its low bits as well.
const castCapability = (program: Readonly<CProgram>, [source, target]: readonly [string, string]): readonly [string, string] => {
  const [from, to] = [nativeOf(program, source), nativeOf(program, target)];
  const read = `${from} value; memcpy(&value, arg_0, sizeof value); ${to} cast = ${wrapC(target, `(${to})value`)};`;
  const fits = `(${from})cast == value && (value < 0) == (cast < 0)`;
  const slots = [
    slot(program, ["IntCast", "cast"], (shape) => `${read} memcpy(output, &cast, sizeof cast); ${returnC(shape, "")}`),
    slot(program, ["IntCast", "try_cast"], (shape) => `${read} ${optionOutput(program, ["IntCast", "try_cast", [source, target]], { valid: fits, value: "cast" })} ${returnC(shape, "")}`),
  ];
  return [keyOf(program, "IntCast", [source, target]), cell(program, "IntCast", slots)];
};

// Itoa writes the digits backwards into a buffer as wide as any 64-bit value's, then copies them into a new String.
const itoa = (program: Readonly<CProgram>, name: string) => (shape: Readonly<CSignature>): string => {
  const native = nativeOf(program, name);
  const magnitude = name.startsWith("i") ? "int64_t wide = value; uint64_t magnitude = wide < 0 ? 0 - (uint64_t)wide : (uint64_t)wide; int negative = wide < 0;" : "uint64_t magnitude = value; int negative = 0;";
  return `${native} value; memcpy(&value, arg_0, sizeof value); ${magnitude}
  char digits[20 + 1]; size_t length = 0;
  do { digits[sizeof digits - 1 - length++] = (char)('0' + magnitude % 10); magnitude /= 10; } while (magnitude != 0);
  if (negative) { digits[sizeof digits - 1 - length++] = '-'; }
  ${returnText(program, shape, "digits + sizeof digits - length")}`;
};

// Atoi reads as Rust's from_str_radix does: an optional sign, `-` only for a signed type, then digits, the first of which
// That is not a digit or overflows the type decides the error; a negative value may reach one past the maximum's
// Magnitude. It gives Result[T, ParseIntError] and consumes the String. `kind` is 0 for a value, else 1 + the error's
// Index in errors.
const errors = ["ParseIntError.empty", "ParseIntError.invalid_digit", "ParseIntError.pos_overflow", "ParseIntError.neg_overflow"];
const atoi = (program: Readonly<CProgram>, name: string) => (shape: Readonly<CSignature>): string => {
  const native = nativeOf(program, name);
  const result = resultOf(program, ["Decimal", "atoi", [name]]);
  return `LumoString *text = arg_0; const char *bytes = text->bytes; size_t length = text->length;
  int negative = ${name.startsWith("i") ? "length > 0 && bytes[0] == '-'" : "0"};
  size_t index = length > 0 && (bytes[0] == '+' || negative) ? 1 : 0;
  int kind = length == 0 ? 1 : index == length ? 2 : 0;
  uint64_t limit = (uint64_t)${maximumC(name)} + (negative ? 1 : 0); uint64_t magnitude = 0;
  for (; kind == 0 && index < length; index++) {
    unsigned digit = (unsigned)(unsigned char)bytes[index] - '0';
    if (digit > 9) { kind = 2; } else if (digit > limit || magnitude > (limit - digit) / 10) { kind = negative ? 4 : 3; } else { magnitude = magnitude * 10 + digit; }
  }
  lumo_release(text);
  ${result.native} result = {0};
  if (kind == 0) { ${setCase(program, result, ["Result.ok", `(${native})(negative ? (int64_t)(0 - magnitude) : (int64_t)magnitude)`])} }
  else { ${setCase(program, result, ["Result.err", errorValue(program, result, errors)])} }
  memcpy(output, &result, sizeof result);
  ${returnC(shape, "")}`;
};

const decimalCapability = (program: Readonly<CProgram>, name: string): readonly [string, string] => [
  keyOf(program, "Decimal", [name]),
  cell(program, "Decimal", [slot(program, ["Decimal", "itoa"], itoa(program, name)), slot(program, ["Decimal", "atoi"], atoi(program, name))]),
];

export const conversionCapabilities = (program: Readonly<CProgram>, integers: readonly string[]): readonly (readonly [string, string])[] => [
  ...hasCap(program, "IntCast") ? integerCasts(integers).map((pair) => castCapability(program, pair)) : [],
  ...hasCap(program, "Decimal") ? integers.map((name) => decimalCapability(program, name)) : [],
];

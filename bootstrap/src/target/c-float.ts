import { caseTag, define, hasCap, memberOf } from "#src/target/c-program.ts";
import { cell, errorValue, keyOf, nativeOf, optionOutput, resultOf, returnText, setCase, slot } from "#src/target/c-provided.ts";
import { floatEffects, isFloatName } from "#src/types/floats.ts";
import { integerRange, targetInteger } from "#src/types/integers.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { FloatEffect } from "#src/types/floats.ts";
import { returnC } from "#src/target/c-types.ts";

// The C runtime's float caps (core's float.lumo). C's own operators, conversions and <math.h> round once under the flags
// Lumo.h describes; bits and text go through lumo.c, whose functions name a float type by its precision.

type Body = (shape: Readonly<CSignature>) => string;
// An operation's body, for the type arguments its cap has.
type Provided = (program: Readonly<CProgram>, args: readonly string[]) => Readonly<Record<string, Body>>;

const precisionC = (name: string): string => name === "f32" ? "FLT_MANT_DIG" : "DBL_MANT_DIG";
const suffixOf = (name: string): string => name === "f32" ? "f" : "";
// Reads the operands, all of one C type, into variables of the names given.
const reads = (native: string, names: readonly string[]): string => names.map((name, index) => `${native} ${name}; memcpy(&${name}, arg_${index}, sizeof ${name});`).join(" ");
// Writes a C value to output.
const gives = (native: string, value: string, shape: Readonly<CSignature>): string => `${native} result = ${value}; memcpy(output, &result, sizeof result); ${returnC(shape, "")}`;

// An operation on values of the float type that gives one, as a C expression of the operands.
const computing = (names: readonly string[], value: (suffix: string) => string) => (program: Readonly<CProgram>, [name]: readonly string[]): Body => {
  const native = nativeOf(program, name);
  return (shape) => `${reads(native, names)} ${gives(native, value(suffixOf(name)), shape)}`;
};
const binary = (tag: string, value: (suffix: string) => string): Provided => (program, args) => ({ [tag]: computing(["left", "right"], value)(program, args) });
const unary = (program: Readonly<CProgram>, args: readonly string[], code: string): Body => computing(["value"], (suffix) => `__builtin_${code}${suffix}(value)`)(program, args);

const zero = 0n;
const one = 1n;
const binaryBase = 2;
// The bounds of an integer type, its least value and one past its largest, which are powers of two or 0, as C literals.
const powerC = (value: bigint): string => `0x1p${value.toString(binaryBase).length - 1}`;
const boundsC = (program: Readonly<CProgram>, name: string): readonly [string, string] => {
  const [least, largest] = integerRange(targetInteger(name, program.types.pointerWidth)) ?? [];
  if (least === undefined || largest === undefined) { throw new Error(`internal error: ${name} is not an integer type`); }
  return [least < zero ? `-${powerC(-least)}` : "0.0", powerC(largest + one)];
};
const inside = (value: string, [low, high]: readonly [string, string]): string => `(double)${value} >= ${low} && (double)${value} < ${high}`;
// The value of `source` as `target` when that is the same number, which it is when it comes back unchanged. C leaves a
// Conversion to an integer type that does not hold the value undefined, so the bounds are checked before each.
const exact: Provided = (program, [source, target]) => ({ exact: (shape): string => {
  const [from, to] = [nativeOf(program, source), nativeOf(program, target)];
  const performed = ["FloatExact", "exact", [source, target]] as const;
  if (!isFloatName(target)) {
    const holds = inside("value", boundsC(program, target));
    return `${reads(from, ["value"])} ${to} cast = ${holds} ? (${to})value : 0; ${optionOutput(program, performed, { valid: `${holds} && (${from})cast == value`, value: "cast" })} ${returnC(shape, "")}`;
  }
  const valid = isFloatName(source) ? "cast == value || value != value" : `${inside("cast", boundsC(program, source))} && (${from})cast == value`;
  return `${reads(from, ["value"])} ${to} cast = (${to})value; ${optionOutput(program, performed, { valid, value: "cast" })} ${returnC(shape, "")}`;
} });
const nearest: Provided = (program, [source, target]) => ({ nearest: (shape) => `${reads(nativeOf(program, source), ["value"])} ${gives(nativeOf(program, target), `(${nativeOf(program, target)})value`, shape)}` });

// Its Option[Ordering] does not name Self, so it is returned rather than written through output.
const compare: Provided = (program, [name]) => ({ compare: (shape): string => {
  const { result } = shape;
  const ordering = memberOf(result, "Option.some")?.type.fields.at(1)?.type;
  if (ordering === undefined) { throw new Error("internal error: FloatCompare does not give an Option"); }
  const [less, equal, greater] = ["Ordering.less", "Ordering.equal", "Ordering.greater"].map((variant) => caseTag(program, ordering, variant));
  return `${reads(nativeOf(program, name), ["left", "right"])} ${result.native} result = {0};
  if (left != left || right != right) { *(int *)&result = ${caseTag(program, result, "Option.none")}; } else { ${setCase(program, result, ["Option.some", `left < right ? ${less} : left > right ? ${greater} : ${equal}`])} }
  ${returnC(shape, "result")}`;
} });
const bits: Provided = (program, [name, integer]) => ({
  to_bits: (shape) => `${reads(nativeOf(program, name), ["value"])} ${gives(nativeOf(program, integer), `(${nativeOf(program, integer)})lumo_float_bits(value, ${precisionC(name)})`, shape)}`,
  from_bits: (shape) => `${reads(nativeOf(program, integer), ["bits"])} ${gives(nativeOf(program, name), `(${nativeOf(program, name)})lumo_float_of(bits, ${precisionC(name)})`, shape)}`,
});
const errors = ["ParseFloatError.empty", "ParseFloatError.invalid", "ParseFloatError.pos_overflow", "ParseFloatError.neg_overflow"];
const text: Provided = (program, [name]) => ({
  write: (shape) => `${reads(nativeOf(program, name), ["value"])} char digits[LUMO_FLOAT_TEXT]; size_t length = lumo_float_write(value, ${precisionC(name)}, digits);\n  ${returnText(program, shape, "digits")}`,
  read: (shape): string => {
    const result = resultOf(program, ["FloatText", "read", [name]]);
    return `LumoString *text = arg_0; double value = 0; int kind = lumo_float_read(text->bytes, text->length, ${precisionC(name)}, &value); lumo_release(text);
  ${result.native} result = {0};
  if (kind == 0) { ${setCase(program, result, ["Result.ok", `(${nativeOf(program, name)})value`])} }
  else { ${setCase(program, result, ["Result.err", errorValue(program, result, errors)])} }
  memcpy(output, &result, sizeof result);
  ${returnC(shape, "")}`;
  },
});

const provided: Readonly<Record<string, Provided>> = {
  FloatAdd: binary("add", () => "left + right"),
  FloatSub: binary("sub", () => "left - right"),
  FloatMul: binary("mul", () => "left * right"),
  FloatDiv: binary("div", () => "left / right"),
  FloatRem: binary("rem", (suffix) => `__builtin_fmod${suffix}(left, right)`),
  FloatSqrt: (program, args) => ({ sqrt: unary(program, args, "sqrt") }),
  FloatFused: (program, args) => ({ mul_add: computing(["left", "right", "add"], (suffix) => `__builtin_fma${suffix}(left, right, add)`)(program, args) }),
  FloatWhole: (program, args) => ({ floor: unary(program, args, "floor"), ceil: unary(program, args, "ceil"), trunc: unary(program, args, "trunc"), round_ties_even: unary(program, args, "rint") }),
  FloatCompare: compare,
  FloatBits: bits,
  FloatNearest: nearest,
  FloatExact: exact,
  FloatText: text,
};

/**
 * The float caps of every float type the program names.
 * @param {CProgram} program The program.
 * @param {readonly string[]} numbers The number types it names.
 * @returns {readonly (readonly [string, string])[]} Each cap's evidence key and C value.
 */
const floatCapabilities = (program: Readonly<CProgram>, numbers: readonly string[]): readonly (readonly [string, string])[] => {
  const [integers, floats] = [numbers.filter((name) => !isFloatName(name)), numbers.filter((name) => isFloatName(name))];
  if (floats.length > 0) { define(program, '_Static_assert(LUMO_IEEE_FLOATS, "floats need IEEE 754 arithmetic: no -ffast-math, and -msse2 -mfpmath=sse on 32-bit x86");'); }
  const effects: readonly FloatEffect[] = [...floats.flatMap((name) => floatEffects(name, { integers, floats })), ...floats.map((name) => ({ capability: "FloatText", args: [name] }))];
  return effects.filter(({ capability }) => hasCap(program, capability)).map(({ capability, args }) => [
    keyOf(program, capability, args),
    cell(program, capability, Object.entries(provided[capability](program, args)).map(([tag, body]: readonly [string, Body]) => slot(program, [capability, tag], body))),
  ]);
};

export { floatCapabilities };

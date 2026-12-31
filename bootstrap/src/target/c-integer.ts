import type { CProgram, OperationInfo } from "#src/target/c-program.ts";
import { abortC, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { cellCall, define, evidenceField, hasCap, operation, staticClosure } from "#src/target/c-program.ts";
import { isNarrow, outsideRange } from "#src/target/c-width.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { conversionCapabilities } from "#src/target/c-conversion.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { floatCapabilities } from "#src/target/c-float.ts";
import { integerRange } from "#src/types/integers.ts";
import { isFloatName } from "#src/types/floats.ts";
import { numbersUsed } from "#src/target/c-numbers-used.ts";

const trapCapability = (program: Readonly<CProgram>): string | undefined => {
  if (!hasCap(program, "Trap")) {return undefined;}
  const trap = operation(program, "Trap", "trap");
  const shape = shapeOf(trap.type);
  const code = program.types.fresh("trap");
  const cell = program.types.fresh("trap_cell");
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { lumo_trap(); }`, `static struct lumo_cap_Trap ${cell} = {.env = {.header = {0}}, .${trap.slot} = ${staticClosure(program, code)}};`);
  return `&${cell}`;
};
// Trap.trap does not return: it stops the program, or aborts when Trap's operation may, and the operation returns that abort.
const arithmeticTrap = (slot: OperationInfo, program: Readonly<CProgram>, reason: string): string => {
  const head = `lumo_trap_reason = "${reason}"; struct lumo_cap_Trap *trap = ${evidenceField(shapeOf(slot.type), "Trap")};`;
  if (!shapeOf(operation(program, "Trap", "trap").type).aborts) {return `${head} ${cellCall(program, ["Trap", "trap"], { cell: "trap", args: "", read: "value" })}; lumo_trap();`;}
  return `${head} ${abortC(shapeOf(slot.type), cellCall(program, ["Trap", "trap"], { cell: "trap", args: "", read: "aborted" }))}`;
};
type Arithmetic = "IntAdd" | "IntSub" | "IntMul" | "IntDiv" | "IntRem";
// IntAdd, IntSub and IntMul trap when the checked builtin reports overflow. IntDiv and IntRem round toward zero, as C does.
// They trap first on a zero divisor and on a signed MIN / -1, whose quotient overflows; C leaves both undefined.
// Negating MIN is the only signed negation that overflows, so it finds a full-width type's MIN without naming its limit.
// A narrower type, as i7 in int8_t, negates its MIN without overflow, so it compares with its own MIN instead.
const containerResult = (capability: Arithmetic, trap: (reason: string) => string, name: string): string => {
  if (capability !== "IntDiv" && capability !== "IntRem") { return `if (__builtin_${capability.slice("Int".length).toLowerCase()}_overflow(left, right, &result)) { ${trap("integer overflow")} }`; }
  const isMinimum = isNarrow(name) ? `left == ${integerRange(name)?.[0] ?? 0}` : "__builtin_sub_overflow(0, left, &result)";
  const minimum = name.startsWith("i") ? `if (right == -1 && ${isMinimum}) { ${trap("integer overflow")} } ` : "";
  return `if (right == 0) { ${trap("division by zero")} } ${minimum}result = left ${capability === "IntDiv" ? "/" : "%"} right;`;
};
// A type narrower than its container, as i7 in int8_t, also traps when the result leaves the type's own range: i7's
// MIN / -1 is 64, which int8_t holds but i7 does not.
const arithmeticResult = (capability: Arithmetic, trap: (reason: string) => string, name: string): string => {
  const checked = containerResult(capability, trap, name);
  return isNarrow(name) ? `${checked} if (${outsideRange(name, "result")}) { ${trap("integer overflow")} }` : checked;
};
const arithmeticCapability = (capability: Arithmetic) => (name: string, slot: OperationInfo, program: Readonly<CProgram>): readonly [string, string] => {
  const shape = shapeOf(slot.type);
  const type = { kind: "name", name, args: [], loc: { line: 1, column: 1 } } as const;
  const { native } = program.types.lower({ kind: "int", name });
  const prefix = capability.slice("Int".length).toLowerCase();
  const code = program.types.fresh(`${prefix}_${name}`);
  const cell = program.types.fresh(`${prefix}_${name}_cell`);
  const result = arithmeticResult(capability, (reason) => arithmeticTrap(slot, program, reason), name);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${native} left, right, result; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); ${result} memcpy(output, &result, sizeof result); ${returnC(shape, "")} }`, `static struct lumo_cap_${capability} ${cell} = {.env = {.header = {0}}, .${slot.slot} = ${staticClosure(program, code)}};`);
  return [evidenceName(program.aliases, { capability, args: [type, type, type], loc: type.loc }), `&${cell}`];
};
// The sign of left - right for two operands of a native type, and for Strings, whose UTF-8 bytes order them by scalar value.
// Operations own their operands, so the String comparison releases both.
const sign = (native: string): string => native === "LumoString *"
  ? "size_t shorter = left->length < right->length ? left->length : right->length; int order = memcmp(left->bytes, right->bytes, shorter); int sign = order != 0 ? (order > 0) - (order < 0) : (left->length > right->length) - (left->length < right->length); lumo_release(left); lumo_release(right);"
  : "int sign = (left > right) - (left < right);";
// Compare returns the Ordering tag whose discriminant is the sign of left - right: Ordering's tags, sorted, stand for -1, 0 and 1.
const compareCapability = (name: string, compare: OperationInfo, program: Readonly<CProgram>): readonly [string, string] => {
  const shape = shapeOf(compare.type);
  const type = { kind: "name", name, args: [], loc: { line: 1, column: 1 } } as const;
  const { native } = program.types.lower(name === "String" ? { kind: "builtin", name } : { kind: "int", name });
  const tags = alternatives(program.types.declared, shape.result.source).flatMap((item) => item.kind === "tag" ? [program.types.tag(item.value)] : []).toSorted((left, right) => left - right);
  const code = program.types.fresh(`compare_${name}`);
  const cell = program.types.fresh(`compare_${name}_cell`);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${native} left; ${native} right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); ${sign(native ?? "")} ${returnC(shape, `((int[]){${tags.join(", ")}})[sign + 1]`)} }`, `static struct lumo_cap_Compare ${cell} = {.env = {.header = {0}}, .${compare.slot} = ${staticClosure(program, code)}};`);
  return [evidenceName(program.aliases, { capability: "Compare", args: [type], loc: type.loc }), `&${cell}`];
};
const arithmetic = (["IntAdd", "IntSub", "IntMul", "IntDiv", "IntRem"] as const).map((capability) => [capability, `trapping_${capability.slice("Int".length).toLowerCase()}`, arithmeticCapability(capability), false] as const);
const integerOperations = [...arithmetic, ["Compare", "compare", compareCapability, true]] as const;
// The integer capabilities of every integer type the program names; Compare also of String.
export const integerCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map<string, string>();
  const trap = trapCapability(program);
  if (trap !== undefined) {values.set("Trap", trap);}
  const integers = numbersUsed(program.lipir).filter((name) => !isFloatName(name));
  for (const [capability, tag, instance, strings] of integerOperations) {
    if (hasCap(program, capability)) {for (const name of strings ? [...integers, "String"] : integers) {values.set(...instance(name, operation(program, capability, tag), program));}}
  }
  return new Map([...values, ...conversionCapabilities(program, integers), ...floatCapabilities(program, numbersUsed(program.lipir))]);
};

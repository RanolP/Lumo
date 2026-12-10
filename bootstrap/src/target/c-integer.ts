import type { CProgram, OperationInfo } from "#src/target/c-program.ts";
import { cellCall, define, evidenceField, hasCap, operation, staticClosure } from "#src/target/c-program.ts";
import { prototypeParameters, resultC, shapeOf } from "#src/target/c-types.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { capabilityKey } from "#src/types/normalize.ts";

const trapCapability = (program: Readonly<CProgram>): string | undefined => {
  if (!hasCap(program, "Trap")) {return undefined;}
  const trap = operation(program, "Trap", "trap");
  const shape = shapeOf(trap.type);
  const code = program.types.fresh("trap");
  const cell = program.types.fresh("trap_cell");
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { lumo_trap(); }`, `static struct lumo_cap_Trap ${cell} = {.env = {.header = {0}}, .${trap.slot} = ${staticClosure(program, code)}};`);
  return `&${cell}`;
};
const overflowTrap = (add: OperationInfo, program: Readonly<CProgram>): string => `lumo_trap_reason = "integer overflow"; struct lumo_cap_Trap *trap = ${evidenceField(shapeOf(add.type), "Trap")}; ${cellCall(program, ["Trap", "trap"], { cell: "trap", args: "" }).replace(", NULL, )", ", NULL)")}; __builtin_unreachable();`;
// Add and Sub trap when the checked builtin reports overflow.
const arithmeticCapability = (capability: "Add" | "Sub") => (name: string, slot: OperationInfo, program: Readonly<CProgram>): readonly [string, string] => {
  const shape = shapeOf(slot.type);
  const type = { kind: "name", name, args: [], loc: { line: 1, column: 1 } } as const;
  const { native } = program.types.lower({ kind: "int", name });
  const prefix = capability === "Add" ? "add" : "sub";
  const code = program.types.fresh(`${prefix}_${name}`);
  const cell = program.types.fresh(`${prefix}_${name}_cell`);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${native} left, right, result; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); if (__builtin_${prefix}_overflow(left, right, &result)) { ${overflowTrap(slot, program)} } memcpy(output, &result, sizeof result); }`, `static struct lumo_cap_${capability} ${cell} = {.env = {.header = {0}}, .${slot.slot} = ${staticClosure(program, code)}};`);
  return [capabilityKey(program.aliases, { capability, args: [type, type, type], loc: type.loc }), `&${cell}`];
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
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${native} left; ${native} right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); ${sign(native ?? "")} return ((int[]){${tags.join(", ")}})[sign + 1]; }`, `static struct lumo_cap_Compare ${cell} = {.env = {.header = {0}}, .${compare.slot} = ${staticClosure(program, code)}};`);
  return [capabilityKey(program.aliases, { capability: "Compare", args: [type], loc: type.loc }), `&${cell}`];
};
const integers = ["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"];
const integerOperations = [["Add", "trapping_add", arithmeticCapability("Add"), integers], ["Sub", "trapping_sub", arithmeticCapability("Sub"), integers], ["Compare", "compare", compareCapability, [...integers, "String"]]] as const;
export const integerCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map<string, string>();
  const trap = trapCapability(program);
  if (trap !== undefined) {values.set("Trap", trap);}
  for (const [capability, tag, instance, names] of integerOperations) {
    if (hasCap(program, capability)) {for (const name of names) {values.set(...instance(name, operation(program, capability, tag), program));}}
  }
  return values;
};

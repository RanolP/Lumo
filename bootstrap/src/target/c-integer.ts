import type { CProgram, OperationInfo } from "#src/target/c-block.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { shapeOf } from "#src/target/c-block.ts";

const trapCapability = (program: Readonly<CProgram>): string | undefined => {
  const trap = program.capabilities.get("Trap")?.operations.get("trap");
  if (trap === undefined) {return undefined;}
  const shape = shapeOf(trap.type);
  const code = program.fresh("trap");
  const cell = program.fresh("trap_cell");
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Trap *").join(", ")}) { lumo_trap(); }`, `static struct lumo_cap_Trap ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, .${trap.slot} = ${code}};`);
  return `&${cell}`;
};
const overflowTrap = (add: OperationInfo, program: Readonly<CProgram>): string => {
  const effect = shapeOf(add.type).effects.find((requirement) => requirement.capability === "Trap");
  const operation = program.capabilities.get("Trap")?.operations.get("trap");
  if (effect === undefined || operation === undefined) {throw new Error("internal error: integer arithmetic requires Trap evidence");}
  const shape = shapeOf(operation.type);
  return `lumo_trap_reason = "integer overflow"; ${shape.evidence} trap_evidence = {0}; struct lumo_cap_Trap *trap = evidence->${effect.field}; trap->${operation.slot}(&trap_evidence, trap, trap->env.boundary); __builtin_unreachable();`;
};
// Add and Sub trap when the checked builtin reports overflow.
const arithmeticCapability = (capability: "Add" | "Sub") => (name: string, operation: OperationInfo, program: Readonly<CProgram>): readonly [string, string] => {
  const shape = shapeOf(operation.type);
  const type = { kind: "name", name, args: [], loc: { line: 1, column: 1 } } as const;
  const { native } = program.types.lower(type);
  const prefix = capability === "Add" ? "add" : "sub";
  const code = program.fresh(`${prefix}_${name}`);
  const cell = program.fresh(`${prefix}_${name}_cell`);
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, `struct lumo_cap_${capability} *`).join(", ")}) { ${native} left, right, result; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); if (__builtin_${prefix}_overflow(left, right, &result)) { ${overflowTrap(operation, program)} } memcpy(output, &result, sizeof result); }`, `static struct lumo_cap_${capability} ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, .${operation.slot} = ${code}};`);
  return [capabilityKey(program.types.aliases, { capability, args: [type, type, type], loc: type.loc }), `&${cell}`];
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
  const { native } = program.types.lower(type);
  const { source } = shape.result;
  const tags = (source.kind === "union" ? source.items : []).flatMap((item) => item.kind === "tag" ? [program.types.tag(item.value)] : []).toSorted((left, right) => left - right);
  const code = program.fresh(`compare_${name}`);
  const cell = program.fresh(`compare_${name}_cell`);
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Compare *").join(", ")}) { ${native} left; ${native} right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); ${sign(native ?? "")} return ((int[]){${tags.join(", ")}})[sign + 1]; }`, `static struct lumo_cap_Compare ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, .${compare.slot} = ${code}};`);
  return [capabilityKey(program.types.aliases, { capability: "Compare", args: [type], loc: type.loc }), `&${cell}`];
};
const integers = ["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"];
const integerOperations = [["Add", "trapping_add", arithmeticCapability("Add"), integers], ["Sub", "trapping_sub", arithmeticCapability("Sub"), integers], ["Compare", "compare", compareCapability, [...integers, "String"]]] as const;
export const integerCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map<string, string>();
  const trap = trapCapability(program);
  if (trap !== undefined) {values.set("Trap", trap);}
  for (const [capability, tag, instance, names] of integerOperations) {
    const operation = program.capabilities.get(capability)?.operations.get(tag);
    if (operation !== undefined) {for (const name of names) {values.set(...instance(name, operation, program));}}
  }
  return values;
};

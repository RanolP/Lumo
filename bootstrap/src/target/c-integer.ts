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
  if (effect === undefined || operation === undefined) {throw new Error("internal error: Add requires Trap evidence");}
  const shape = shapeOf(operation.type);
  return `${shape.evidence} trap_evidence = {0}; struct lumo_cap_Trap *trap = evidence->${effect.field}; trap->${operation.slot}(&trap_evidence, trap, trap->env.boundary); __builtin_unreachable();`;
};
const addCapability = (name: string, add: OperationInfo, program: Readonly<CProgram>): readonly [string, string] => {
  const shape = shapeOf(add.type);
  const type = { kind: "name", name, args: [], loc: { line: 1, column: 1 } } as const;
  const { native } = program.types.lower(type);
  const code = program.fresh(`add_${name}`);
  const cell = program.fresh(`add_${name}_cell`);
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Add *").join(", ")}) { ${native} left, right, result; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right); if (__builtin_add_overflow(left, right, &result)) { ${overflowTrap(add, program)} } memcpy(output, &result, sizeof result); }`, `static struct lumo_cap_Add ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, .${add.slot} = ${code}};`);
  return [capabilityKey(program.types.aliases, { capability: "Add", args: [type, type, type], loc: type.loc }), `&${cell}`];
};
export const integerCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map<string, string>();
  const trap = trapCapability(program);
  if (trap !== undefined) {values.set("Trap", trap);}
  const add = program.capabilities.get("Add")?.operations.get("trapping_add");
  if (add !== undefined) {for (const name of ["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"]) {values.set(...addCapability(name, add, program));}}
  return values;
};

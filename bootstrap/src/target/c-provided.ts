import type { CSignature, CType } from "#src/target/c-types.ts";
import { abortC, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { caseTag, cellCall, define, evidenceField, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import type { CProgram } from "#src/target/c-program.ts";
import { allocFree } from "#src/target/c-text.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { instantiate } from "#src/lipir/types.ts";
import { isFloatName } from "#src/types/floats.ts";
import { variantPath } from "#src/types/variant-tags.ts";

// What the caps the C runtime provides at number types are written with.

const loc = { line: 1, column: 1 } as const;
const named = (name: string): { readonly kind: "name"; readonly name: string; readonly args: readonly []; readonly loc: typeof loc } => ({ kind: "name", name, args: [], loc });
const numberType = (name: string): { readonly kind: "int" | "float"; readonly name: string } => ({ kind: isFloatName(name) ? "float" : "int", name });
const nativeOf = (program: Readonly<CProgram>, name: string): string => program.types.lower(numberType(name)).native ?? "";
const cell = (program: Readonly<CProgram>, capability: string, slots: readonly string[]): string => {
  const name = program.types.fresh(`${capability.toLowerCase()}_cell`);
  define(program, `static struct lumo_cap_${capability} ${name} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${name}`;
};
// A slot of `capability`'s operation `tag` whose C function has the body given for its form.
const slot = (program: Readonly<CProgram>, [capability, tag]: readonly [string, string], body: (shape: Readonly<CSignature>) => string): string => {
  const info = operation(program, capability, tag);
  const shape = shapeOf(info.type);
  const code = program.types.fresh(`${capability.toLowerCase()}_${tag}`);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${body(shape)} }`);
  return `.${info.slot} = ${staticClosure(program, code)}`;
};

type Operation = readonly [string, string, readonly string[]];
// The C type of what an operation of `capability` at the number types `args` returns.
const resultOf = (program: Readonly<CProgram>, [capability, tag, args]: Operation): CType => {
  const concrete = instantiate(operation(program, capability, tag).type.source, args.map((name) => numberType(name)));
  if (concrete?.kind !== "fn") { throw new Error(`internal error: ${capability}.${tag} is not a function`); }
  return program.types.lower(concrete.result);
};
// The statement that sets a case of a sum `result` to its tag and payload.
const setCase = (program: Readonly<CProgram>, result: CType, [suffix, payload]: readonly [string, string]): string => {
  const member = result.fields.find((field) => variantPath(field.tag ?? "").endsWith(suffix));
  const [tagField, valueField] = [member?.type.fields.at(0)?.name ?? "", member?.type.fields.at(1)?.name ?? ""];
  return `result.${member?.name ?? ""}.${tagField} = ${caseTag(program, result, suffix)}; result.${member?.name ?? ""}.${valueField} = ${payload};`;
};
// Statements that write to output the Option[T] an operation returns: none unless `valid` holds, otherwise some of `value`.
const optionOutput = (program: Readonly<CProgram>, performed: Operation, { valid, value }: { readonly valid: string; readonly value: string }): string => {
  const result = resultOf(program, performed);
  return `${result.native} result = {0};
  if (!(${valid})) { *(int *)&result = ${caseTag(program, result, "Option.none")}; } else { ${setCase(program, result, ["Option.some", value])} }
  memcpy(output, &result, sizeof result);`;
};
// Statements that return a new String of the `length` bytes at `text`, in a Block from the operation's Alloc, whose header
// Records that Alloc. Out_of_memory returns only when its clause aborted, and the operation returns that abort.
const returnText = (program: Readonly<CProgram>, shape: Readonly<CSignature>, text: string): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  return `struct lumo_cap_Alloc *alloc = ${evidenceField(shape, "Alloc")};
  struct lumo_cap_AllocError *alloc_error = ${evidenceField(shape, "AllocError")};
  size_t capacity = sizeof(LumoString) + length;
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "capacity, LUMO_CELL_ALIGN", read: "value" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${abortC(shape, cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity", read: "aborted" }))} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoString *string = block.address;
  *string = (LumoString){{LUMO_REFERENCE_ONE, NULL, {${allocFree(program)}, alloc}, block.length}, length, (const char *)(string + 1)};
  lumo_retain(alloc);
  memcpy((char *)(string + 1), ${text}, length);
  ${returnC(shape, "string")}`;
};
// The value of an error of core's `kinds`, its case the C expression `kind` counts from 1, in a Result an operation gives.
const errorValue = (program: Readonly<CProgram>, result: Readonly<CType>, kinds: readonly string[]): string => {
  const error = result.fields.find((field) => variantPath(field.tag ?? "").endsWith("Result.err"))?.type.fields.at(1)?.type;
  if (error === undefined) { throw new Error("internal error: a Result without an error"); }
  return `((int[]){${kinds.map((suffix) => caseTag(program, error, suffix)).join(", ")}})[kind - 1]`;
};
// The key of `capability` at number types.
const keyOf = (program: Readonly<CProgram>, capability: string, args: readonly string[]): string => evidenceName(program.aliases, { capability, args: args.map((name) => named(name)), loc });

export { cell, errorValue, keyOf, nativeOf, optionOutput, resultOf, returnText, setCase, slot };

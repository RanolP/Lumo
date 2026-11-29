import type { CProgram, FunctionInfo, OperationInfo, Writer } from "#src/target/c-block.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import type { CType } from "#src/target/c-types.ts";
import { integerCapabilities } from "#src/target/c-integer.ts";
import { shapeOf } from "#src/target/c-block.ts";

const loopBody = (program: Readonly<CProgram>, type: CType): string => {
  const again = type.fields.find((member) => member.tag === "again");
  const done = type.fields.find((member) => member.tag === "done");
  if (again === undefined || done === undefined) {throw new Error("unsupported runtime Loop result");}
  return `LumoLoopStep step = lumo_io()->next(arg_0); ${type.native} result = {0}; if (step.done) { result.${done.name}.field_0 = ${program.types.tag("done")}; } else { result.${again.name}.field_0 = ${program.types.tag("again")}; result.${again.name}.field_1 = step.value; } return result;`;
};
export const runtimeCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map(integerCapabilities(program));
  for (const [name, capability] of [...program.capabilities].filter(([capabilityName]: readonly [string, unknown]) => capabilityName === "Console" || capabilityName === "Loop")) {
    const slots = [...capability.operations].map(([tag, operation]: readonly [string, OperationInfo]) => {
      const shape = shapeOf(operation.type);
      const code = program.fresh("io_operation");
      const body = name === "Console" && tag === "print" ? "return lumo_io()->print(arg_0);" : loopBody(program, shape.result);
      program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, `struct lumo_cap_${name} *`).join(", ")}) { ${body} }`);
      return `.${operation.slot} = ${code}`;
    });
    const cell = program.fresh("io_capability");
    program.define(`static struct lumo_cap_${name} ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, ${slots.join(", ")}};`);
    values.set(name, `&${cell}`);
  }
  return values;
};
export const mainBody = (main: FunctionInfo | undefined, values: Readonly<ReadonlyMap<string, string>>, out: Writer): void => {
  if (main === undefined) {out.line(String.raw`fprintf(stderr, "program does not declare fn main\n");`, "return 1;"); return;}
  const shape = shapeOf(main.type);
  out.line(`${shape.evidence} evidence = {${shape.effects.map((effect) => `.${effect.field} = ${values.get(effect.key) ?? values.get(effect.capability) ?? "NULL"}`).join(", ") || "0"}};`, `${shape.result.native} result = ${main.name}(&evidence, NULL, NULL);`, "if (lumo_abort.flag) return 1;");
  if (shape.result.witness !== undefined) {out.line(`(${shape.result.witness})->drop(${shape.result.witness}, &result);`);}
  out.line("return lumo_runtime_finish();");
};

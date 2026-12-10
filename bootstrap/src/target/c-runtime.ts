import type { CProgram, CapabilityInfo, FunctionInfo, OperationInfo, Writer } from "#src/target/c-block.ts";
import { caseTag, textCapabilities } from "#src/target/c-text.ts";
import { fsCapability, runtimeProvided } from "#src/interface.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import type { CType } from "#src/target/c-types.ts";
import { integerCapabilities } from "#src/target/c-integer.ts";
import { memoryCapabilities } from "#src/target/c-memory.ts";
import { shapeOf } from "#src/target/c-block.ts";

const loopBody = (program: Readonly<CProgram>, type: CType): string => {
  const again = type.fields.find((member) => member.tag === "again");
  const done = type.fields.find((member) => member.tag === "done");
  if (again === undefined || done === undefined) {throw new Error("unsupported runtime Loop result");}
  return `LumoLoopStep step = lumo_io()->next(arg_0); ${type.native} result = {0}; if (step.done) { result.${done.name}.field_0 = ${program.types.tag("done")}; } else { result.${again.name}.field_0 = ${program.types.tag("again")}; result.${again.name}.field_1 = step.value; } return result;`;
};
// Fs.read's Got: the byte, the end, or the error code the runtime gives.
const readBody = (program: Readonly<CProgram>, type: CType): string => {
  const [byte, failed] = ["Got.byte", "Got.failed"].map((suffix) => type.fields.find((member) => member.tag?.endsWith(suffix) === true));
  if (byte === undefined || failed === undefined) {throw new Error("unsupported runtime Fs.read result");}
  return `uint8_t value = 0; int32_t code = lumo_fs_read(arg_0, &value); ${type.native} result = {0};
  if (code == 0) { result.${byte.name}.field_0 = ${caseTag(program, type, "Got.byte")}; result.${byte.name}.field_1 = value; }
  else if (code < 0) { *(int *)&result = ${caseTag(program, type, "Got.end")}; }
  else { result.${failed.name}.field_0 = ${caseTag(program, type, "Got.failed")}; result.${failed.name}.field_1 = code; }
  return result;`;
};
const fsBody = (program: Readonly<CProgram>, tag: string, result: CType): string => {
  switch (tag) {
    case "open": case "create": {return `return lumo_fs_open(arg_0, ${tag === "create" ? "true" : "false"});`;}
    case "read": {return readBody(program, result);}
    case "write": {return "return lumo_fs_write(arg_0, arg_1);";}
    case "flush": case "close": {return `return lumo_fs_${tag}(arg_0);`;}
    default: {throw new Error(`unsupported runtime Fs.${tag}`);}
  }
};
const ioBody = (program: Readonly<CProgram>, name: string, { tag, result }: { readonly tag: string; readonly result: CType }): string => {
  if (name === fsCapability) {return fsBody(program, tag, result);}
  return name === "Console" && tag === "print" ? "return lumo_io()->print(arg_0);" : loopBody(program, result);
};
const passable = new Set(["uint8_t", "uint16_t", "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t", "size_t", "ptrdiff_t"]);
// Lumo names may hold characters C identifiers cannot; each becomes its code point between underscores.
const hexadecimal = 16;
const cIdentifier = (name: string): string => name.replaceAll(/[^A-Za-z0-9_]/gu, (character) => `_${character.codePointAt(0)?.toString(hexadecimal) ?? ""}_`);

// The C function that implements an operation outside the program: `lumo_extern_Clock_now` for `Clock`'s `now`.
const externSymbol = (capability: string, operation: string): string => `lumo_extern_${cIdentifier(capability)}_${cIdentifier(operation)}`;

// An operation of a cap from outside the program calls its extern C function; only integers and () cross that boundary.
const externOperation = (program: Readonly<CProgram>, name: string, [tag, operation]: readonly [string, OperationInfo]): string => {
  const shape = shapeOf(operation.type);
  const natives = shape.parameters.map((type) => type.native ?? "");
  const unit = shape.result.native === "LumoUnit";
  if (natives.some((native) => !passable.has(native)) || (!unit && !passable.has(shape.result.native ?? ""))) {throw new Error(`${name}.${tag}: an operation implemented outside the program takes and returns only integers and () on the C target`);}
  const symbol = externSymbol(name, tag);
  const call = `${symbol}(${natives.map((_native, index) => `arg_${index}`).join(", ")})`;
  const code = program.fresh("extern_operation");
  program.define(`${unit ? "void" : resultC(shape)} ${symbol}(${natives.join(", ") || "void"});`, `static ${resultC(shape)} ${code}(${signatureArguments(shape, `struct lumo_cap_${name} *`).join(", ")}) { ${unit ? `${call}; return (LumoUnit){0};` : `return ${call};`} }`);
  return `.${operation.slot} = ${code}`;
};

// A cap that nothing in the program implements comes from outside it, from code linked into the program.
const externCapability = (program: Readonly<CProgram>, name: string, capability: CapabilityInfo): string => {
  const slots = [...capability.operations].map((entry: readonly [string, OperationInfo]) => externOperation(program, name, entry));
  const cell = program.fresh("extern_capability");
  program.define(`static struct lumo_cap_${name} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// Caps that handlers inside the program implement are not main's requirements, so they get no extern functions.
const externCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => {
  const main = program.functions.get("main");
  const required = new Set(main === undefined ? [] : shapeOf(main.type).effects.map((effect) => effect.capability));
  return [...program.capabilities].filter(([name, capability]: readonly [string, Readonly<CapabilityInfo>]) => required.has(name) && !runtimeProvided.has(name) && capability.declaration.parameters.length === 0).map(([name, capability]: readonly [string, Readonly<CapabilityInfo>]) => [name, externCapability(program, name, capability)]);
};

export const runtimeCapabilities = (program: Readonly<CProgram>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map([...integerCapabilities(program), ...textCapabilities(program), ...memoryCapabilities(program)]);
  for (const [name, capability] of [...program.capabilities].filter(([capabilityName]: readonly [string, unknown]) => ["Console", "Loop", fsCapability].includes(capabilityName))) {
    const slots = [...capability.operations].map(([tag, operation]: readonly [string, OperationInfo]) => {
      const shape = shapeOf(operation.type);
      const code = program.fresh("io_operation");
      const body = ioBody(program, name, { tag, result: shape.result });
      program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, `struct lumo_cap_${name} *`).join(", ")}) { ${body} }`);
      return `.${operation.slot} = ${code}`;
    });
    const cell = program.fresh("io_capability");
    program.define(`static struct lumo_cap_${name} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
    values.set(name, `&${cell}`);
  }
  return new Map([...values, ...externCapabilities(program)]);
};
export const mainBody = (main: FunctionInfo | undefined, values: Readonly<ReadonlyMap<string, string>>, out: Writer): void => {
  if (main === undefined) {out.line(String.raw`fprintf(stderr, "program does not declare fn main\n");`, "return 1;"); return;}
  const shape = shapeOf(main.type);
  out.line(`${shape.evidence} evidence = {${shape.effects.map((effect) => `.${effect.field} = ${values.get(effect.key) ?? values.get(effect.capability) ?? "NULL"}`).join(", ") || "0"}};`, `${shape.result.native} result = ${main.name}(&evidence, NULL, NULL);`, "if (lumo_abort.flag) return 1;");
  if (shape.result.witness !== undefined) {out.line(`(${shape.result.witness})->drop(${shape.result.witness}, &result);`);}
  out.line("return lumo_runtime_finish();");
};

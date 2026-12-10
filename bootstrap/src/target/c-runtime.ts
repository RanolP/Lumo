import type { CProgram, OperationInfo } from "#src/target/c-program.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import type { CapDeclaration, LipirFunction, Type } from "#src/lipir/syntax.ts";
import { cIdentifier, prototypeParameters, resultC, shapeOf } from "#src/target/c-types.ts";
import { caseTag, define, hasCap, operation, staticClosure } from "#src/target/c-program.ts";
import { fsCapability, runtimeProvided } from "#src/interface.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { expand } from "#src/lipir/types.ts";
import { integerCapabilities } from "#src/target/c-integer.ts";
import { layoutCapabilities } from "#src/target/c-layout.ts";
import { memoryCapabilities } from "#src/target/c-memory.ts";
import { textCapabilities } from "#src/target/c-text.ts";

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
const passable: ReadonlySet<string> = new Set(["uint8_t", "uint16_t", "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t", "size_t", "ptrdiff_t"]);
// The C function that implements an operation outside the program: `lumo_extern_Clock_now` for `Clock`'s `now`.
const externSymbol = (capability: string, tag: string): string => `lumo_extern_${cIdentifier(capability)}_${cIdentifier(tag)}`;

// An operation of a cap from outside the program calls its extern C function; only integers and () cross that boundary.
const externOperation = (program: Readonly<CProgram>, name: string, [tag, info]: readonly [string, OperationInfo]): string => {
  const shape = shapeOf(info.type);
  const natives = shape.parameters.map((type) => type.native ?? "");
  const unit = shape.result.native === "LumoUnit";
  if (natives.some((native) => !passable.has(native)) || (!unit && !passable.has(shape.result.native ?? ""))) {throw new Error(`${name}.${tag}: an operation implemented outside the program takes and returns only integers and () on the C target`);}
  const symbol = externSymbol(name, tag);
  const call = `${symbol}(${natives.map((_native, index) => `arg_${index}`).join(", ")})`;
  const code = program.types.fresh("extern_operation");
  define(program, `${unit ? "void" : resultC(shape)} ${symbol}(${natives.join(", ") || "void"});`, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${unit ? `${call}; return (LumoUnit){0};` : `return ${call};`} }`);
  return `.${info.slot} = ${staticClosure(program, code)}`;
};

// A cap that nothing in the program implements comes from outside it, from code linked into the program.
const externCapability = (program: Readonly<CProgram>, capability: Readonly<CapDeclaration>): string => {
  const { name } = capability;
  const slots = capability.operations.map(({ key }) => externOperation(program, name, [key, operation(program, name, key)]));
  const cell = program.types.fresh("extern_capability");
  define(program, `static struct lumo_cap_${cIdentifier(name)} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// Caps that handlers inside the program implement are not main's requirements, so they get no extern functions.
const externCapabilities = (program: Readonly<CProgram>, required: Readonly<ReadonlySet<string>>): readonly (readonly [string, string])[] => program.lipir.caps.filter(({ name, parameters }) => required.has(name) && !runtimeProvided.has(name) && parameters.length === 0).map((capability) => [capability.name, externCapability(program, capability)]);

const ioCapability = (program: Readonly<CProgram>, name: string): string => {
  const slots = program.lipir.caps.find((cap) => cap.name === name)?.operations.map(({ key }) => {
    const info = operation(program, name, key);
    const shape = shapeOf(info.type);
    const code = program.types.fresh("io_operation");
    define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${ioBody(program, name, { tag: key, result: shape.result })} }`);
    return `.${info.slot} = ${staticClosure(program, code)}`;
  }) ?? [];
  const cell = program.types.fresh("io_capability");
  define(program, `static struct lumo_cap_${cIdentifier(name)} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// The caps the runtime hands main, by evidence key or cap name; `required` names the caps main requires.
const runtimeCapabilities = (program: Readonly<CProgram>, required: Readonly<ReadonlySet<string>>): Readonly<ReadonlyMap<string, string>> => {
  const values = new Map([...integerCapabilities(program), ...textCapabilities(program), ...memoryCapabilities(program)]);
  for (const name of ["Console", "Loop", fsCapability].filter((each) => hasCap(program, each))) {values.set(name, ioCapability(program, name));}
  return new Map([...values, ...externCapabilities(program, required)]);
};

// The runtime's cap main takes as a named cap parameter.
const mainParameter = (program: Readonly<CProgram>, values: Readonly<ReadonlyMap<string, string>>, type: Type): string => {
  const cap = expand(program.types.declared, type);
  if (cap.kind !== "cap") {throw new Error("internal error: main takes a value parameter");}
  const args = cap.args.map((item) => ({ kind: "name", name: item.kind === "int" || item.kind === "builtin" ? item.name : "?", args: [], loc: { line: 1, column: 1 } }) as const);
  return values.get(capabilityKey(program.aliases, { capability: cap.name, args, loc: { line: 1, column: 1 } })) ?? values.get(cap.name) ?? "NULL";
};

/**
 * What main is called with after its self: its evidence record of the runtime's caps and the caps it takes by name.
 * @param {CProgram} program The program.
 * @param {LipirFunction} main The function that implements main.
 * @param {CSignature} shape Main's C form.
 * @returns {readonly string[]} The C arguments.
 */
export const mainArguments = (program: Readonly<CProgram>, main: Readonly<LipirFunction>, shape: Readonly<CSignature>): readonly string[] => {
  const keys = [...shape.evidence.fields.map(({ type }) => type.key), ...shape.parameters.map(({ key }) => key)];
  const required = new Set(keys.flatMap((key) => key.startsWith("cap ") ? [key.slice("cap ".length)] : []));
  const values = new Map([...runtimeCapabilities(program, required), ...layoutCapabilities(program, main.evidence.type)]);
  const evidence = shape.evidence.fields.map((field) => `.${field.name} = ${values.get(field.key ?? "") ?? values.get(field.type.key.slice("cap ".length)) ?? "NULL"}`);
  const record = shape.evidence.native === undefined || shape.evidence.fields.length === 0 ? "NULL" : `&(${shape.evidence.native.replace(/\s*\*$/u, "")}){${evidence.join(", ")}}`;
  return [record, ...main.parameters.map(({ type }) => mainParameter(program, values, type))];
};

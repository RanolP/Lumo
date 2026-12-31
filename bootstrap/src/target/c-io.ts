import { abortC, cIdentifier, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { argsCapability, fsCapability, reporterCapability } from "#src/interface.ts";
import { caseTag, cellCall, define, evidenceField, hasCap, memberOf, operation, staticClosure } from "#src/target/c-program.ts";
import { readOsString, returnOsString } from "#src/target/c-os-string.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";

// Fs.read's Got: the byte, the end, or the error code the runtime gives.
const readBody = (program: Readonly<CProgram>, shape: Readonly<CSignature>): string => {
  const type = shape.result;
  const [byte, failed] = ["Got.byte", "Got.failed"].map((suffix) => memberOf(type, suffix));
  if (byte === undefined || failed === undefined) {throw new Error("unsupported runtime Fs.read result");}
  return `uint8_t value = 0; int32_t code = lumo_fs_read(arg_0, &value); ${type.native} result = {0};
  if (code == 0) { result.${byte.name}.field_0 = ${caseTag(program, type, "Got.byte")}; result.${byte.name}.field_1 = value; }
  else if (code < 0) { *(int *)&result = ${caseTag(program, type, "Got.end")}; }
  else { result.${failed.name}.field_0 = ${caseTag(program, type, "Got.failed")}; result.${failed.name}.field_1 = code; }
  ${returnC(shape, "result")}`;
};
// Fs.open and create, of the file whose name is the OsString they take.
const openBody = (program: Readonly<CProgram>, shape: Readonly<CSignature>, create: boolean): string => {
  const path = shape.parameters.at(0);
  if (path === undefined) {throw new Error("unsupported runtime Fs.open");}
  return `${readOsString(program, path, "arg_0")} int32_t handle = lumo_fs_open(bytes, length, ${create ? "true" : "false"}); lumo_release(held); ${returnC(shape, "handle")}`;
};
const fsBody = (program: Readonly<CProgram>, tag: string, shape: Readonly<CSignature>): string => {
  switch (tag) {
    case "open": case "create": {return openBody(program, shape, tag === "create");}
    case "style": {return returnC(shape, `lumo_fs_is_windows() ? ${caseTag(program, shape.result, "Style.windows")} : ${caseTag(program, shape.result, "Style.posix")}`);}
    case "read": {return readBody(program, shape);}
    case "write": {return returnC(shape, "lumo_fs_write(arg_0, arg_1)");}
    case "flush": case "close": case "standard": {return returnC(shape, `lumo_fs_${tag}(arg_0)`);}
    default: {throw new Error(`unsupported runtime Fs.${tag}`);}
  }
};
// The caps a function requires, by name.
const requiredCaps = (shape: Readonly<CSignature>): ReadonlySet<string> => new Set([...shape.evidence.fields.map(({ type }) => type.key), ...shape.parameters.map(({ key }) => key)].flatMap((key) => key.startsWith("cap ") ? [key.slice("cap ".length)] : []));
// Args.get past the end performs the Raise[Missing] it is handed, and returns to its performer only with an abort.
const argsBody = (program: Readonly<CProgram>, tag: string, shape: Readonly<CSignature>): string => {
  if (tag === "len") {return returnC(shape, "lumo_args_len()");}
  const capability = [...requiredCaps(shape)].at(0);
  if (tag !== "get" || capability === undefined) {throw new Error(`unsupported runtime Args.${tag}`);}
  const raised = cellCall(program, [capability, "raise"], { cell: evidenceField(shape, capability), args: "&lumo_w_tag, &missing", read: "aborted" });
  return `if (arg_0 < lumo_args_len()) { ${returnOsString(program, shape, "lumo_args_get(arg_0)")} } int missing = ${program.types.tag("core#Missing.Missing")}; ${abortC(shape, raised)}`;
};
// Std.test's TestReporter: lumo_reporter_start(arg_0) for start, and so on; each returns ().
const hostBody = (tag: string, shape: Readonly<CSignature>): string => `lumo_reporter_${tag}(${Array.from({ length: shape.parameters.length }, (_argument, index) => `arg_${index}`).join(", ")}); ${returnC(shape, "(LumoUnit){0}")}`;

// The body of an operation of a cap the runtime implements for IO.
const ioBody = (program: Readonly<CProgram>, name: string, { tag, shape }: { readonly tag: string; readonly shape: Readonly<CSignature> }): string => {
  if (name === fsCapability) {return fsBody(program, tag, shape);}
  return name === argsCapability ? argsBody(program, tag, shape) : hostBody(tag, shape);
};
// A cap the runtime implements for IO, std.cli's Args, std.fs's Fs or std.test's TestReporter, each operation through its lumo_ functions.
const ioCapability = (program: Readonly<CProgram>, name: string): string => {
  const slots = program.lipir.caps.find((cap) => cap.name === name)?.operations.map(({ key }) => {
    const info = operation(program, name, key);
    const shape = shapeOf(info.type);
    const code = program.types.fresh("io_operation");
    define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${ioBody(program, name, { tag: key, shape })} }`);
    return `.${info.slot} = ${staticClosure(program, code)}`;
  }) ?? [];
  const cell = program.types.fresh("io_capability");
  define(program, `static struct lumo_cap_${cIdentifier(name)} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// The caps the runtime implements for IO, by name, of those the program has.
const ioCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => [argsCapability, fsCapability, reporterCapability].filter((name) => hasCap(program, name)).map((name) => [name, ioCapability(program, name)]);

// Whether main reads the process's arguments, through std.cli's Args.
const takesArguments = (main: Readonly<CSignature>): boolean => requiredCaps(main).has(argsCapability);

export { ioCapabilities, requiredCaps, takesArguments };

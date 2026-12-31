import type { CSignature, CType } from "#src/target/c-types.ts";
import { abortC, cIdentifier, returnC, shapeOf } from "#src/target/c-types.ts";
import { argsCapability, fsCapability, reporterCapability } from "#src/interface.ts";
import { caseTag, cellCall, define, defineFunction, evidenceField, hasCap, memberOf, operation, staticClosure } from "#src/target/c-program.ts";
import { readOsString, returnOsString } from "#src/target/c-os-string.ts";
import type { CProgram } from "#src/target/c-program.ts";

// The assignments that make the C value at `target`, of a sum type, its case `suffix`, whose fields after the tag hold
// `values`. A case without fields is its tag alone, and so is a sum of such cases.
const givenCase = (program: Readonly<CProgram>, type: CType, { target, suffix, values }: { readonly target: string; readonly suffix: string; readonly values: readonly string[] }): string => {
  const [member, tag] = [memberOf(type, suffix), caseTag(program, type, suffix)];
  const place = member === undefined ? target : `${target}.${member.name}`;
  return values.length === 0 ? `${place} = ${tag};` : [tag, ...values].map((value, index) => `${place}.field_${index} = ${value};`).join(" ");
};
// A core Bytes of the slice `seen`.
const bytesOf = (program: Readonly<CProgram>, type: CType | undefined): string => `(${type?.native ?? ""}){${program.types.tag("core#Bytes.Bytes")}, seen.region, seen.start, seen.length}`;
const peekBody = (program: Readonly<CProgram>, shape: Readonly<CSignature>): string => {
  const { result } = shape;
  const given = (suffix: string, value: string): string => `{ ${givenCase(program, result, { target: "result", suffix, values: [value] })} }`;
  const bytes = bytesOf(program, memberOf(result, "Peeked.bytes")?.type.fields.at(1)?.type);
  return `LumoSlice seen; int32_t code = lumo_fs_peek(arg_0, arg_1, &seen); ${result.native} result = {0};
  if (code == LUMO_FS_MORE) ${given("Peeked.bytes", bytes)} else if (code == LUMO_FS_END) ${given("Peeked.end", bytes)} else if (code == LUMO_FS_FULL) ${given("Peeked.full", bytes)}
  else ${given("Peeked.failed", "code")}
  ${returnC(shape, "result")}`;
};
// Fs.read gives what it did and, last, the Bytes it appended to.
const readBody = (program: Readonly<CProgram>, shape: Readonly<CSignature>): string => {
  const [into, got] = shape.result.fields.toReversed();
  const given = (suffix: string, ...values: readonly string[]): string => `{ ${givenCase(program, got.type, { target: `result.${got.name}`, suffix, values })} }`;
  return `LumoSlice seen = {arg_1.field_1, arg_1.field_2, arg_1.field_3}; int32_t code = lumo_fs_read(arg_0, &seen, arg_2); ${shape.result.native} result = {0};
  result.${into.name} = ${bytesOf(program, into.type)};
  if (code == LUMO_FS_MORE) ${given("Got.more")} else if (code == LUMO_FS_END) ${given("Got.end")} else if (code == LUMO_FS_FULL) ${given("Got.full")}
  else ${given("Got.failed", "code")}
  ${returnC(shape, "result")}`;
};
const sendBody = (program: Readonly<CProgram>, shape: Readonly<CSignature>): string => {
  const [tag, count, stop] = shape.result.fields;
  const given = (suffix: string, ...values: readonly string[]): string => `{ ${givenCase(program, stop.type, { target: `result.${stop.name}`, suffix, values })} }`;
  return `size_t count; int32_t code; LumoFsStop stopped = lumo_fs_send(arg_0, arg_1, arg_2, &count, &code); ${shape.result.native} result = {0};
  result.${tag.name} = ${program.types.tag("std.fs#Sent.Sent")}; result.${count.name} = count;
  if (stopped == LUMO_FS_ENDED) ${given("Halt.end")} else if (stopped == LUMO_FS_MOST) ${given("Halt.most")} else if (stopped == LUMO_FS_NO_ROOM) ${given("Halt.full")}
  else if (stopped == LUMO_FS_UNREAD) ${given("Halt.unread", "code")}
  else ${given("Halt.unwritten", "code")}
  ${returnC(shape, "result")}`;
};
const writeBody = (shape: Readonly<CSignature>): string => `int32_t code = lumo_fs_write(arg_0, (const uint8_t *)(arg_1.field_1 + 1) + arg_1.field_2, arg_1.field_3); lumo_release(arg_1.field_1); ${returnC(shape, "code")}`;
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
    case "peek": {return peekBody(program, shape);}
    case "read": {return readBody(program, shape);}
    case "send": {return sendBody(program, shape);}
    case "write": {return writeBody(shape);}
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
  const raised = cellCall(program, [capability, "raise"], { cell: evidenceField(shape, capability), args: ["&lumo_w_tag", "&missing"], read: "aborted" });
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
    defineFunction(program, shape, { code, body: ioBody(program, name, { tag: key, shape }) });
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

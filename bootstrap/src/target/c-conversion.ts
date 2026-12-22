import type { CSignature, CType } from "#src/target/c-types.ts";
import { abortC, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { caseTag, cellCall, define, evidenceField, hasCap, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import { maximumC, wrapC } from "#src/target/c-width.ts";
import type { CProgram } from "#src/target/c-program.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { instantiate } from "#src/lipir/types.ts";
import { integerCasts } from "#src/types/integers.ts";
import { ownerFree } from "#src/target/c-text.ts";
import { variantPath } from "#src/types/variant-tags.ts";

// The C runtime's IntCast, C conversions, and its Decimal, whose itoa allocates the String as Text's concat does.

const loc = { line: 1, column: 1 } as const;
const named = (name: string): { readonly kind: "name"; readonly name: string; readonly args: readonly []; readonly loc: typeof loc } => ({ kind: "name", name, args: [], loc });
const nativeOf = (program: Readonly<CProgram>, name: string): string => program.types.lower({ kind: "int", name }).native ?? "";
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
// The C type of what an operation of `capability` at the integer `args` returns.
const resultOf = (program: Readonly<CProgram>, [capability, tag, args]: Operation): CType => {
  const concrete = instantiate(operation(program, capability, tag).type.source, args.map((name) => ({ kind: "int", name })));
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

// Cast converts as C does, which GCC and Clang define as Rust's `as`: the value modulo the target's size. Try_cast keeps
// The value when converting back gives it again with the same sign. A narrow target, as i7, keeps its low bits as well.
const castCapability = (program: Readonly<CProgram>, [source, target]: readonly [string, string]): readonly [string, string] => {
  const [from, to] = [nativeOf(program, source), nativeOf(program, target)];
  const read = `${from} value; memcpy(&value, arg_0, sizeof value); ${to} cast = ${wrapC(target, `(${to})value`)};`;
  const fits = `(${from})cast == value && (value < 0) == (cast < 0)`;
  const slots = [
    slot(program, ["IntCast", "cast"], (shape) => `${read} memcpy(output, &cast, sizeof cast); ${returnC(shape, "")}`),
    slot(program, ["IntCast", "try_cast"], (shape) => `${read} ${optionOutput(program, ["IntCast", "try_cast", [source, target]], { valid: fits, value: "cast" })} ${returnC(shape, "")}`),
  ];
  return [evidenceName(program.aliases, { capability: "IntCast", args: [named(source), named(target)], loc }), cell(program, "IntCast", slots)];
};

// Itoa writes the digits backwards into a buffer as wide as any 64-bit value's, then copies them into a new String in a
// Block from its Alloc, whose header records its Owner. Out_of_memory returns only when its clause aborted, and itoa
// Returns that abort.
const itoa = (program: Readonly<CProgram>, name: string) => (shape: Readonly<CSignature>): string => {
  const native = nativeOf(program, name);
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  const magnitude = name.startsWith("i") ? "int64_t wide = value; uint64_t magnitude = wide < 0 ? 0 - (uint64_t)wide : (uint64_t)wide; int negative = wide < 0;" : "uint64_t magnitude = value; int negative = 0;";
  return `${native} value; memcpy(&value, arg_0, sizeof value); ${magnitude}
  char digits[20 + 1]; size_t length = 0;
  do { digits[sizeof digits - 1 - length++] = (char)('0' + magnitude % 10); magnitude /= 10; } while (magnitude != 0);
  if (negative) { digits[sizeof digits - 1 - length++] = '-'; }
  struct lumo_cap_Alloc *alloc = ${evidenceField(shape, "Alloc")};
  struct lumo_cap_Owner *owner = ${evidenceField(shape, "Owner")};
  struct lumo_cap_AllocError *alloc_error = ${evidenceField(shape, "AllocError")};
  size_t capacity = sizeof(LumoString) + length;
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "capacity, LUMO_CELL_ALIGN", read: "value" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${abortC(shape, cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity", read: "aborted" }))} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoString *string = block.address;
  *string = (LumoString){{LUMO_REFERENCE_ONE, NULL, {${ownerFree(program)}, owner}, block.length}, length, (const char *)(string + 1)};
  lumo_retain(owner);
  memcpy((char *)(string + 1), digits + sizeof digits - length, length);
  ${returnC(shape, "string")}`;
};

// Atoi reads as Rust's from_str_radix does: an optional sign, `-` only for a signed type, then digits, the first of which
// That is not a digit or overflows the type decides the error; a negative value may reach one past the maximum's
// Magnitude. It gives Result[T, ParseIntError] and consumes the String. `kind` is 0 for a value, else 1 + the error's
// Index in errors.
const errors = ["ParseIntError.empty", "ParseIntError.invalid_digit", "ParseIntError.pos_overflow", "ParseIntError.neg_overflow"];
const atoi = (program: Readonly<CProgram>, name: string) => (shape: Readonly<CSignature>): string => {
  const native = nativeOf(program, name);
  const result = resultOf(program, ["Decimal", "atoi", [name]]);
  const error = result.fields.find((field) => variantPath(field.tag ?? "").endsWith("Result.err"))?.type.fields.at(1)?.type;
  if (error === undefined) { throw new Error("internal error: Decimal.atoi's error is not ParseIntError"); }
  return `LumoString *text = arg_0; const char *bytes = text->bytes; size_t length = text->length;
  int negative = ${name.startsWith("i") ? "length > 0 && bytes[0] == '-'" : "0"};
  size_t index = length > 0 && (bytes[0] == '+' || negative) ? 1 : 0;
  int kind = length == 0 ? 1 : index == length ? 2 : 0;
  uint64_t limit = (uint64_t)${maximumC(name)} + (negative ? 1 : 0); uint64_t magnitude = 0;
  for (; kind == 0 && index < length; index++) {
    unsigned digit = (unsigned)(unsigned char)bytes[index] - '0';
    if (digit > 9) { kind = 2; } else if (digit > limit || magnitude > (limit - digit) / 10) { kind = negative ? 4 : 3; } else { magnitude = magnitude * 10 + digit; }
  }
  lumo_release(text);
  ${result.native} result = {0};
  if (kind == 0) { ${setCase(program, result, ["Result.ok", `(${native})(negative ? (int64_t)(0 - magnitude) : (int64_t)magnitude)`])} }
  else { ${setCase(program, result, ["Result.err", `((int[]){${errors.map((suffix) => caseTag(program, error, suffix)).join(", ")}})[kind - 1]`])} }
  memcpy(output, &result, sizeof result);
  ${returnC(shape, "")}`;
};

const decimalCapability = (program: Readonly<CProgram>, name: string): readonly [string, string] => [
  evidenceName(program.aliases, { capability: "Decimal", args: [named(name)], loc }),
  cell(program, "Decimal", [slot(program, ["Decimal", "itoa"], itoa(program, name)), slot(program, ["Decimal", "atoi"], atoi(program, name))]),
];

export const conversionCapabilities = (program: Readonly<CProgram>, integers: readonly string[]): readonly (readonly [string, string])[] => [
  ...hasCap(program, "IntCast") ? integerCasts(integers).map((pair) => castCapability(program, pair)) : [],
  ...hasCap(program, "Decimal") ? integers.map((name) => decimalCapability(program, name)) : [],
];

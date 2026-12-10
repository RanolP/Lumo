import { caseTag, cellCall, define, evidenceField, hasCap, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import { prototypeParameters, resultC, shapeOf } from "#src/target/c-types.ts";
import type { CProgram } from "#src/target/c-program.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { instantiate } from "#src/lipir/types.ts";
import { integerCasts } from "#src/types/integers.ts";
import { ownerFree } from "#src/target/c-text.ts";

// The C runtime's IntCast, C conversions, and its Decimal, whose itoa allocates the String as Text's concat does.

const loc = { line: 1, column: 1 } as const;
const named = (name: string): { readonly kind: "name"; readonly name: string; readonly args: readonly []; readonly loc: typeof loc } => ({ kind: "name", name, args: [], loc });
const nativeOf = (program: Readonly<CProgram>, name: string): string => program.types.lower({ kind: "int", name }).native ?? "";
// The largest value of a native integer type, by the C macro that names it.
const maximumOf = (native: string): string => ({ size_t: "SIZE_MAX", ptrdiff_t: "PTRDIFF_MAX" } as Readonly<Record<string, string>>)[native] ?? native.replace(/_t$/u, "_MAX").toUpperCase();
const cell = (program: Readonly<CProgram>, capability: string, slots: readonly string[]): string => {
  const name = program.types.fresh(`${capability.toLowerCase()}_cell`);
  define(program, `static struct lumo_cap_${capability} ${name} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${name}`;
};
// A slot of `capability`'s operation `tag` whose C function has the body given.
const slot = (program: Readonly<CProgram>, [capability, tag]: readonly [string, string], body: string): string => {
  const info = operation(program, capability, tag);
  const shape = shapeOf(info.type);
  const code = program.types.fresh(`${capability.toLowerCase()}_${tag}`);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${body} }`);
  return `.${info.slot} = ${staticClosure(program, code)}`;
};

// Statements that write to output the Option[T] an operation of `capability` at `args` returns: none unless `valid`
// Holds, otherwise some of `value`.
const optionOutput = (program: Readonly<CProgram>, [capability, tag, args]: readonly [string, string, readonly string[]], { valid, value }: { readonly valid: string; readonly value: string }): string => {
  const concrete = instantiate(operation(program, capability, tag).type.source, args.map((name) => ({ kind: "int", name })));
  if (concrete?.kind !== "fn") { throw new Error(`internal error: ${capability}.${tag} is not a function`); }
  const result = program.types.lower(concrete.result);
  const some = result.fields.find((member) => member.tag?.endsWith("Option.some") === true);
  const [tagField, valueField] = [some?.type.fields.at(0)?.name ?? "", some?.type.fields.at(1)?.name ?? ""];
  return `${result.native} result = {0};
  if (!(${valid})) { *(int *)&result = ${caseTag(program, result, "Option.none")}; }
  else { result.${some?.name ?? ""}.${tagField} = ${caseTag(program, result, "Option.some")}; result.${some?.name ?? ""}.${valueField} = ${value}; }
  memcpy(output, &result, sizeof result);`;
};

// Cast converts as C does, which GCC and Clang define as Rust's `as`: the value modulo the target's size. Try_cast keeps
// The value when converting back gives it again with the same sign.
const castCapability = (program: Readonly<CProgram>, [source, target]: readonly [string, string]): readonly [string, string] => {
  const [from, to] = [nativeOf(program, source), nativeOf(program, target)];
  const read = `${from} value; memcpy(&value, arg_0, sizeof value); ${to} cast = (${to})value;`;
  const fits = `(${from})cast == value && (value < 0) == (cast < 0)`;
  const slots = [
    slot(program, ["IntCast", "cast"], `${read} memcpy(output, &cast, sizeof cast);`),
    slot(program, ["IntCast", "try_cast"], `${read} ${optionOutput(program, ["IntCast", "try_cast", [source, target]], { valid: fits, value: "cast" })}`),
  ];
  return [capabilityKey(program.aliases, { capability: "IntCast", args: [named(source), named(target)], loc }), cell(program, "IntCast", slots)];
};

// Itoa writes the digits backwards into a buffer as wide as any 64-bit value's, then copies them into a new String in a
// Block from its Alloc, whose header records its Owner. Out_of_memory returns only when its clause aborted.
const itoa = (program: Readonly<CProgram>, name: string): string => {
  const native = nativeOf(program, name);
  const shape = shapeOf(operation(program, "Decimal", "itoa").type);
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
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "capacity, LUMO_CELL_ALIGN" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity" })}; return NULL; }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoString *string = block.address;
  *string = (LumoString){{LUMO_REFERENCE_ONE, NULL, {${ownerFree(program)}, owner}, block.length}, length, (const char *)(string + 1)};
  lumo_retain(owner);
  memcpy((char *)(string + 1), digits + sizeof digits - length, length);
  return string;`;
};

// Atoi takes an optional sign, `-` only for a signed type, then decimal digits, and gives none for anything else or a
// Value beyond the type's range: a negative value may reach one past the maximum's magnitude. It consumes the String.
const atoi = (program: Readonly<CProgram>, name: string): string => {
  const native = nativeOf(program, name);
  const minus = name.startsWith("i") ? " || bytes[0] == '-'" : "";
  return `LumoString *text = arg_0; const char *bytes = text->bytes; size_t length = text->length; size_t index = 0;
  int negative = length > 0 && bytes[0] == '-';
  if (length > 0 && (bytes[0] == '+'${minus})) { index = 1; }
  uint64_t limit = (uint64_t)${maximumOf(native)} + (negative ? 1 : 0); uint64_t magnitude = 0; int valid = index < length;
  for (; valid && index < length; index++) {
    unsigned digit = (unsigned)(unsigned char)bytes[index] - '0';
    if (digit > 9 || magnitude > (limit - digit) / 10) { valid = 0; } else { magnitude = magnitude * 10 + digit; }
  }
  lumo_release(text);
  ${optionOutput(program, ["Decimal", "atoi", [name]], { valid: "valid", value: `(${native})(negative ? (int64_t)(0 - magnitude) : (int64_t)magnitude)` })}`;
};

const decimalCapability = (program: Readonly<CProgram>, name: string): readonly [string, string] => [
  capabilityKey(program.aliases, { capability: "Decimal", args: [named(name)], loc }),
  cell(program, "Decimal", [slot(program, ["Decimal", "itoa"], itoa(program, name)), slot(program, ["Decimal", "atoi"], atoi(program, name))]),
];

export const conversionCapabilities = (program: Readonly<CProgram>, integers: readonly string[]): readonly (readonly [string, string])[] => [
  ...hasCap(program, "IntCast") ? integerCasts.map((pair) => castCapability(program, pair)) : [],
  ...hasCap(program, "Decimal") ? integers.map((name) => decimalCapability(program, name)) : [],
];

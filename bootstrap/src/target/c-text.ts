import { abortC, prototypeParameters, resultC, returnC, shapeOf } from "#src/target/c-types.ts";
import { caseTag, cellCall, define, evidenceField, hasCap, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import { evidenceName } from "#src/types/normalize.ts";
import { variantPath } from "#src/types/variant-tags.ts";

// The runtime's own Alloc cell, which main hands the program; a cell built from it takes the runtime's fast path.
const defaultAlloc = "lumo_default_alloc";

// The C runtime's Owner and Alloc, over malloc and free, its AllocError, which traps, and its Text[String], whose concat
// Allocates each String it makes as one Block from the Alloc it is handed, holding header, length and bytes together.
// The String's header records the Owner that Block goes back to.

// Statements that return an Option[Block] from an operation of form `shape`: none when `failed` holds, otherwise some of `block`.
const optionBlock = (program: Readonly<CProgram>, shape: Readonly<CSignature>, outcome: { readonly failed: string; readonly block: string }): string => {
  const type = shape.result;
  const some = type.fields.find((member) => variantPath(member.tag ?? "").endsWith("Option.some"));
  const [tagField, blockField] = [some?.type.fields.at(0), some?.type.fields.at(1)];
  if (some === undefined || tagField === undefined || blockField === undefined) {throw new Error("internal error: Option[Block] has no some case");}
  return `${type.native} result = {0}; if (${outcome.failed}) { *(int *)&result = ${caseTag(program, type, "Option.none")}; ${returnC(shape, "result")} } result.${some.name}.${tagField.name} = ${caseTag(program, type, "Option.some")}; result.${some.name}.${blockField.name} = ${outcome.block}; ${returnC(shape, "result")}`;
};
type Body = (shape: Readonly<CSignature>) => string;
// A static cell of the runtime's cap `capability` whose operations have the C bodies given, named `name` if given.
const runtimeCell = (program: Readonly<CProgram>, [capability, name]: readonly [string, string?], bodies: Readonly<ReadonlyMap<string, Body>>): string => {
  const slots = [...bodies].map(([tag, body]: readonly [string, Body]) => {
    const info = operation(program, capability, tag);
    const shape = shapeOf(info.type);
    const code = program.types.fresh(`${capability.toLowerCase()}_${tag}`);
    define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${body(shape)} }`);
    return `.${info.slot} = ${staticClosure(program, code)}`;
  });
  const cell = name ?? program.types.fresh(`${capability.toLowerCase()}_cell`);
  // The runtime's Alloc is its own Owner's: its cells record the default Owner.
  const owner = capability === "Alloc" ? ", .owner = {lumo_default_free, NULL}" : "";
  define(program, `static struct lumo_cap_${capability} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}${owner}};`);
  return `&${cell}`;
};
const ownerCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["Owner"], new Map([["free", (shape: Readonly<CSignature>): string => `lumo_block_free(arg_0, arg_1); ${returnC(shape, "(LumoUnit){0}")}`]]));
const allocCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["Alloc", defaultAlloc], new Map([
  ["allocate", (shape: Readonly<CSignature>): string => `LumoBlock block; ${optionBlock(program, shape, { failed: "!lumo_block_allocate(arg_0, arg_1, &block)", block: "block" })}`],
  // Malloc cannot grow a block in place.
  ["resize", (shape: Readonly<CSignature>): string => `(void)arg_0; (void)arg_1; (void)arg_2; ${returnC(shape, String(caseTag(program, shape.result, "Bool.false")))}`],
  ["remap", (shape: Readonly<CSignature>): string => `LumoBlock block = arg_0; ${optionBlock(program, shape, { failed: "!lumo_block_remap(&block, arg_1, arg_2)", block: "block" })}`],
]));
// The default AllocError reports running out of memory and traps.
const allocErrorCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["AllocError"], new Map([["out_of_memory", (): string => String.raw`(void)arg_0; lumo_trap_reason = "out of memory"; lumo_trap();`]]));

const allocCall = (program: Readonly<CProgram>, tag: string, args: string): string => cellCall(program, ["Alloc", tag], { cell: "alloc", args, read: "value" });

// What the concat body needs: the allocator's results, the trampoline its Strings record as their Owner's free, and
// The statements that perform AllocError for `capacity` bytes and return its abort.
interface ConcatParts { readonly program: Readonly<CProgram>; readonly free: string; readonly outOfMemory: string }

// Left is a String nothing else holds whose Block concat's Owner owns: write right after its bytes, first growing its
// Whole Block in place or moving it. A move moves the header too, so the String's address and `bytes` change.
const reuseBranch = ({ program, free, outOfMemory }: ConcatParts): string => {
  const resized = shapeOf(operation(program, "Alloc", "resize").type).result;
  const remapped = shapeOf(operation(program, "Alloc", "remap").type).result;
  return `if ((left->header.references >> LUMO_FLAG_BITS) == 1 && left->header.owner.free == ${free} && left->header.owner.context == owner) {
    LumoString *string = left;
    if (string->header.length < size) {
      LumoBlock block = {string, string->header.length};
      if (${allocCall(program, "resize", "block, LUMO_CELL_ALIGN, capacity")} == ${caseTag(program, resized, "Bool.true")}) { string->header.length = capacity; }
      else {
        ${remapped.native} moved = ${allocCall(program, "remap", "block, LUMO_CELL_ALIGN, capacity")};
        if (*(const int *)&moved == ${caseTag(program, remapped, "Option.none")}) { ${outOfMemory} }
        block = ${someBlock(remapped, "moved")};
        string = block.address; string->header.length = block.length; string->bytes = (const char *)(string + 1);
      }
    }
    memcpy((char *)(string + 1) + string->length, right->bytes, right->length);
    string->length = length;
    lumo_release(right);
    memcpy(output, &string, sizeof string);
    return NULL;
  }`;
};
// Otherwise copy both into a new String in a Block from concat's Alloc, whose header records concat's Owner.
const copyBranch = ({ program, free, outOfMemory }: ConcatParts): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  return `${allocated.native} given = ${allocCall(program, "allocate", "capacity, LUMO_CELL_ALIGN")};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoString *string = block.address;
  *string = (LumoString){{LUMO_REFERENCE_ONE, NULL, {${free}, owner}, block.length}, length, (const char *)(string + 1)};
  lumo_retain(owner);
  memcpy((char *)(string + 1), left->bytes, left->length);
  memcpy((char *)(string + 1) + left->length, right->bytes, right->length);
  lumo_release(left); lumo_release(right);
  memcpy(output, &string, sizeof string);
  return NULL;`;
};

// The trampoline a String's header records as its Owner's free: it frees the Block through the Owner cap cell the
// Header keeps as context, then releases that cap. Also the statements that perform AllocError.out_of_memory through
// The concat's `alloc_error`.
const ownerFrees = new WeakMap<Readonly<CProgram>, string>();
const ownerFree = (program: Readonly<CProgram>): string => {
  const known = ownerFrees.get(program);
  if (known !== undefined) {return known;}
  const free = program.types.fresh("owner_free");
  define(program, `static void ${free}(void *context, LumoBlock block, size_t align) { struct lumo_cap_Owner *owner = context; ${cellCall(program, ["Owner", "free"], { cell: "owner", args: "block, align", read: "value" })}; lumo_release(owner); }`);
  ownerFrees.set(program, free);
  return free;
};
const concatParts = (program: Readonly<CProgram>): ConcatParts => {
  const free = ownerFree(program);
  // Out_of_memory returns only when its clause aborted: concat then releases the Strings it was given and returns the abort.
  const outOfMemory = `const LumoBoundary *aborted = ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity", read: "aborted" })}; lumo_release(left); lumo_release(right); return aborted;`;
  return { program, free, outOfMemory };
};

// Statements that take a Block of `size` bytes from the operation's Alloc into `block`, or perform AllocError and then,
// When its clause aborted, run `abandon`, which returns the abort in `aborted`.
const allocate = (program: Readonly<CProgram>, size: string, abandon: string): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  return `${allocated.native} given = ${allocCall(program, "allocate", `${size}, LUMO_CELL_ALIGN`)};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { const LumoBoundary *aborted = ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: size, read: "aborted" })}; ${abandon} }
  LumoBlock block = ${someBlock(allocated, "given")};`;
};
const allocating = (shape: Readonly<CSignature>): string => `struct lumo_cap_Alloc *alloc = ${evidenceField(shape, "Alloc")};
  struct lumo_cap_Owner *owner = ${evidenceField(shape, "Owner")};
  struct lumo_cap_AllocError *alloc_error = ${evidenceField(shape, "AllocError")};`;

// Text's UTF-8 operations. A C String already holds UTF-8, so utf8_len is its length, encode copies its bytes into a
// Region of Layout[u8] with all of them claimed, and decode copies a Region's bytes into a new String. Both record the
// Operation's Owner, as concat's Strings do; a Region of u8 drops nothing, so it needs no dispose.
type Utf8Body = (shape: Readonly<CSignature>) => string;
const utf8Bodies = (program: Readonly<CProgram>, { free }: ConcatParts): Readonly<Record<string, Utf8Body>> => ({
  utf8_len: (shape) => `LumoString *text; memcpy(&text, arg_0, sizeof text); size_t length = text->length; lumo_release(text); ${returnC(shape, "length")}`,
  encode: (shape) => `LumoString *text; memcpy(&text, arg_0, sizeof text);
  ${allocating(shape)}
  size_t size = sizeof(LumoRegion) + text->length;
  ${allocate(program, "size", `lumo_release(text); ${abortC(shape, "aborted")}`)}
  LumoRegion *region = block.address;
  *region = (LumoRegion){{LUMO_REFERENCE_ONE, NULL, {${free}, owner}, block.length}, text->length, text->length, &lumo_w_u8};
  lumo_retain(owner);
  memcpy(region + 1, text->bytes, text->length);
  lumo_release(text);
  ${returnC(shape, "region")}`,
  decode: (shape) => `LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2;
  if (start > region->claimed || length > region->claimed - start) { lumo_trap_reason = "region index out of range"; lumo_trap(); }
  ${allocating(shape)}
  size_t size = sizeof(LumoString) + length;
  ${allocate(program, "size", `lumo_release(region); ${abortC(shape, "aborted")}`)}
  LumoString *string = block.address;
  *string = (LumoString){{LUMO_REFERENCE_ONE, NULL, {${free}, owner}, block.length}, length, (const char *)(string + 1)};
  lumo_retain(owner);
  memcpy((char *)(string + 1), (unsigned char *)(region + 1) + start, length);
  lumo_release(region);
  memcpy(output, &string, sizeof string);
  ${returnC(shape, "")}`,
});
const utf8Operations = (program: Readonly<CProgram>, parts: ConcatParts): readonly string[] => Object.entries(utf8Bodies(program, parts)).map(([tag, body]: readonly [string, Utf8Body]) => {
  const info = operation(program, "Text", tag);
  const shape = shapeOf(info.type);
  const code = program.types.fresh(`text_${tag}`);
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${body(shape)} }`);
  return `.${info.slot} = ${staticClosure(program, code)}`;
});

// Concat writes into left's bytes when left is a String nothing else holds in a Block its Owner owns; otherwise it
// Copies both into a new Block. `size` is the Block length the result needs. A Block grows to hold at least twice left's
// Bytes, so appending in a loop copies each byte a bounded number of times.
const textCapability = (program: Readonly<CProgram>): readonly [string, string] => {
  const concat = operation(program, "Text", "concat");
  const shape = shapeOf(concat.type);
  const parts = concatParts(program);
  const code = program.types.fresh("text_concat");
  define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) {
  LumoString *left; LumoString *right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right);
  struct lumo_cap_Alloc *alloc = ${evidenceField(shape, "Alloc")};
  struct lumo_cap_Owner *owner = ${evidenceField(shape, "Owner")};
  struct lumo_cap_AllocError *alloc_error = ${evidenceField(shape, "AllocError")};
  size_t length = left->length + right->length;
  size_t size = sizeof(LumoString) + length;
  size_t capacity = sizeof(LumoString) + (length < 2 * left->length ? 2 * left->length : length);
  ${reuseBranch(parts)}
  ${copyBranch(parts)}
}`);
  const slots = [`.${concat.slot} = ${staticClosure(program, code)}`, ...utf8Operations(program, parts)];
  const cell = program.types.fresh("text_cell");
  define(program, `static struct lumo_cap_Text ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  const type = { kind: "name", name: "String", args: [], loc: { line: 1, column: 1 } } as const;
  return [evidenceName(program.aliases, { capability: "Text", args: [type], loc: type.loc }), `&${cell}`];
};

const textCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => [
  ...hasCap(program, "Owner") ? [["Owner", ownerCapability(program)] as const] : [],
  ...hasCap(program, "Alloc") ? [["Alloc", allocCapability(program)] as const] : [],
  ...hasCap(program, "AllocError") ? [["AllocError", allocErrorCapability(program)] as const] : [],
  ...hasCap(program, "Text") ? [textCapability(program)] : [],
];

export { defaultAlloc, ownerFree, textCapabilities };

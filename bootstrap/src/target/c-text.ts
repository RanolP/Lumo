import type { CProgram, OperationInfo } from "#src/target/c-block.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import type { CType } from "#src/target/c-types.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { shapeOf } from "#src/target/c-block.ts";

// The runtime's own Alloc cell, which main hands the program; a cell built from it takes the runtime's fast path.
const defaultAlloc = "lumo_default_alloc";

// The C runtime's Owner and Alloc, over malloc and free, its AllocError, which traps, and its Text[String], whose concat
// Allocates each String it makes as one Block from the Alloc it is handed, holding header, length and bytes together.
// The String's header records the Owner that Block goes back to.

const operation = (program: Readonly<CProgram>, capability: string, tag: string): OperationInfo => {
  const found = program.capabilities.get(capability)?.operations.get(tag);
  if (found === undefined) {throw new Error(`internal error: core declares no ${capability}.${tag}`);}
  return found;
};
const caseTag = (program: Readonly<CProgram>, type: CType, suffix: string): number => {
  const { source } = type;
  const tag = (source.kind === "union" ? source.items : []).flatMap((item) => {
    if (item.kind === "tag") {return [item.value];}
    const first = item.kind === "tuple" ? item.items.at(0) : undefined;
    return first?.kind === "tag" ? [first.value] : [];
  }).find((value) => value.endsWith(suffix));
  if (tag === undefined) {throw new Error(`internal error: ${type.key} has no ${suffix} case`);}
  return program.types.tag(tag);
};
// Statements that return an Option[Block]: none when `failed` holds, otherwise some of `block`.
const optionBlock = (program: Readonly<CProgram>, type: CType, outcome: { readonly failed: string; readonly block: string }): string => {
  const some = type.fields.find((member) => member.tag?.endsWith("Option.some") === true);
  const [tagField, blockField] = [some?.type.fields.at(0), some?.type.fields.at(1)];
  if (some === undefined || tagField === undefined || blockField === undefined) {throw new Error("internal error: Option[Block] has no some case");}
  return `${type.native} result = {0}; if (${outcome.failed}) { *(int *)&result = ${caseTag(program, type, "Option.none")}; return result; } result.${some.name}.${tagField.name} = ${caseTag(program, type, "Option.some")}; result.${some.name}.${blockField.name} = ${outcome.block}; return result;`;
};
// The C expression that reads the Block out of an Option[Block] known to be some.
const someBlock = (type: CType, value: string): string => {
  const some = type.fields.find((member) => member.tag?.endsWith("Option.some") === true);
  return `${value}.${some?.name ?? ""}.${some?.type.fields.at(1)?.name ?? ""}`;
};

type Body = (result: Readonly<CType>) => string;
// A static cell of the runtime's cap `capability` whose operations have the C bodies given, named `name` if given.
const runtimeCell = (program: Readonly<CProgram>, [capability, name]: readonly [string, string?], bodies: Readonly<ReadonlyMap<string, Body>>): string => {
  const slots = [...bodies].map(([tag, body]: readonly [string, Body]) => {
    const info = operation(program, capability, tag);
    const shape = shapeOf(info.type);
    const code = program.fresh(`${capability.toLowerCase()}_${tag}`);
    program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, `struct lumo_cap_${capability} *`).join(", ")}) { ${body(shape.result)} }`);
    return `.${info.slot} = ${code}`;
  });
  const cell = name ?? program.fresh(`${capability.toLowerCase()}_cell`);
  // The runtime's Alloc is its own Owner's: its cells record the default Owner.
  const owner = capability === "Alloc" ? ", .owner = {lumo_default_free, NULL}" : "";
  program.define(`static struct lumo_cap_${capability} ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}${owner}};`);
  return `&${cell}`;
};
const ownerCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["Owner"], new Map([["free", (): string => "lumo_block_free(arg_0, arg_1); return (LumoUnit){0};"]]));
const allocCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["Alloc", defaultAlloc], new Map([
  ["allocate", (result: Readonly<CType>): string => `LumoBlock block; ${optionBlock(program, result, { failed: "!lumo_block_allocate(arg_0, arg_1, &block)", block: "block" })}`],
  // Malloc cannot grow a block in place.
  ["resize", (result: Readonly<CType>): string => `(void)arg_0; (void)arg_1; (void)arg_2; return ${caseTag(program, result, "Bool.false")};`],
  ["remap", (result: Readonly<CType>): string => `LumoBlock block = arg_0; ${optionBlock(program, result, { failed: "!lumo_block_remap(&block, arg_1, arg_2)", block: "block" })}`],
]));
// The default AllocError reports running out of memory and traps.
const allocErrorCapability = (program: Readonly<CProgram>): string => runtimeCell(program, ["AllocError"], new Map([["out_of_memory", (): string => String.raw`(void)arg_0; lumo_trap_reason = "out of memory"; lumo_trap();`]]));

// A call of an operation of `capability` through the cell `cell`, which needs no evidence of its own.
const cellCall = (program: Readonly<CProgram>, [capability, tag]: readonly [string, string], { cell, args }: { readonly cell: string; readonly args: string }): string => {
  const info = operation(program, capability, tag);
  return `${cell}->${info.slot}(&(${shapeOf(info.type).evidence}){0}, ${cell}, ${cell}->env.boundary, ${args})`;
};
const allocCall = (program: Readonly<CProgram>, tag: string, args: string): string => cellCall(program, ["Alloc", tag], { cell: "alloc", args });

// What the concat body needs: the allocator's results, the trampoline its Strings record as their Owner's free, and
// The statements that perform AllocError for `capacity` bytes.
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
    return;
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
  memcpy(output, &string, sizeof string);`;
};

// The trampoline a String's header records as its Owner's free: it frees the Block through the Owner cap cell the
// Header keeps as context, then releases that cap. Also the statements that perform AllocError.out_of_memory through
// The concat's `alloc_error`.
const ownerFrees = new WeakMap<Readonly<CProgram>, string>();
const ownerFree = (program: Readonly<CProgram>): string => {
  const known = ownerFrees.get(program);
  if (known !== undefined) {return known;}
  const free = program.fresh("owner_free");
  program.define(`static void ${free}(void *context, LumoBlock block, size_t align) { struct lumo_cap_Owner *owner = context; ${cellCall(program, ["Owner", "free"], { cell: "owner", args: "block, align" })}; lumo_release(owner); }`);
  ownerFrees.set(program, free);
  return free;
};
const concatParts = (program: Readonly<CProgram>): ConcatParts => {
  const free = ownerFree(program);
  // Out_of_memory returns only when its clause aborted: concat then releases the Strings it was given and returns.
  const outOfMemory = `${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity" })}; lumo_release(left); lumo_release(right); return;`;
  return { program, free, outOfMemory };
};

// Concat writes into left's bytes when left is a String nothing else holds in a Block its Owner owns; otherwise it
// Copies both into a new Block. `size` is the Block length the result needs. A Block grows to hold at least twice left's
// Bytes, so appending in a loop copies each byte a bounded number of times.
const textCapability = (program: Readonly<CProgram>): readonly [string, string] => {
  const concat = operation(program, "Text", "concat");
  const shape = shapeOf(concat.type);
  const field = (capability: string): string => shape.effects.find((effect) => effect.capability === capability)?.field ?? "";
  const parts = concatParts(program);
  const code = program.fresh("text_concat");
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Text *").join(", ")}) {
  LumoString *left; LumoString *right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right);
  struct lumo_cap_Alloc *alloc = evidence->${field("Alloc")};
  struct lumo_cap_Owner *owner = evidence->${field("Owner")};
  struct lumo_cap_AllocError *alloc_error = evidence->${field("AllocError")};
  size_t length = left->length + right->length;
  size_t size = sizeof(LumoString) + length;
  size_t capacity = sizeof(LumoString) + (length < 2 * left->length ? 2 * left->length : length);
  ${reuseBranch(parts)}
  ${copyBranch(parts)}
}`);
  const cell = program.fresh("text_cell");
  program.define(`static struct lumo_cap_Text ${cell} = {.env = {.header = {0}}, .${concat.slot} = ${code}};`);
  const type = { kind: "name", name: "String", args: [], loc: { line: 1, column: 1 } } as const;
  return [capabilityKey(program.types.aliases, { capability: "Text", args: [type], loc: type.loc }), `&${cell}`];
};

const textCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => [
  ...program.capabilities.has("Owner") ? [["Owner", ownerCapability(program)] as const] : [],
  ...program.capabilities.has("Alloc") ? [["Alloc", allocCapability(program)] as const] : [],
  ...program.capabilities.has("AllocError") ? [["AllocError", allocErrorCapability(program)] as const] : [],
  ...program.capabilities.has("Text") ? [textCapability(program)] : [],
];

export { caseTag, cellCall, defaultAlloc, operation, ownerFree, someBlock, textCapabilities };

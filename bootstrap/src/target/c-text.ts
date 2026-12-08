import type { CProgram, OperationInfo } from "#src/target/c-block.ts";
import { resultC, signatureArguments } from "#src/target/c-signature.ts";
import type { CType } from "#src/target/c-types.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { shapeOf } from "#src/target/c-block.ts";

// The C runtime's Alloc, over malloc, and its Text[String], whose concat allocates through the Alloc it is handed.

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

const allocCapability = (program: Readonly<CProgram>): string => {
  const bodies = new Map([
    ["allocate", (result: Readonly<CType>): string => `LumoBlock block; ${optionBlock(program, result, { failed: "!lumo_block_allocate(arg_0, arg_1, &block)", block: "block" })}`],
    // Malloc cannot grow a block in place.
    ["resize", (result: Readonly<CType>): string => `(void)arg_0; (void)arg_1; (void)arg_2; return ${caseTag(program, result, "Bool.false")};`],
    ["remap", (result: Readonly<CType>): string => `LumoBlock block = arg_0; ${optionBlock(program, result, { failed: "!lumo_block_remap(&block, arg_1, arg_2)", block: "block" })}`],
    ["free", (_result: Readonly<CType>): string => "lumo_block_free(arg_0, arg_1); return (LumoUnit){0};"],
  ]);
  const slots = [...bodies].map(([tag, body]: readonly [string, (result: Readonly<CType>) => string]) => {
    const info = operation(program, "Alloc", tag);
    const shape = shapeOf(info.type);
    const code = program.fresh(`alloc_${tag}`);
    program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Alloc *").join(", ")}) { ${body(shape.result)} }`);
    return `.${info.slot} = ${code}`;
  });
  const cell = program.fresh("alloc_cell");
  program.define(`static struct lumo_cap_Alloc ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

// A call of an Alloc operation through the allocator `alloc`, which needs no evidence of its own.
const allocCall = (program: Readonly<CProgram>, tag: string, args: string): string => {
  const info = operation(program, "Alloc", tag);
  return `alloc->${info.slot}(&(${shapeOf(info.type).evidence}){0}, alloc, alloc->env.boundary, ${args})`;
};

// What the concat body needs: the allocator's results, the buffer's dispose function, and the statements that trap.
interface ConcatParts { readonly program: Readonly<CProgram>; readonly dispose: string; readonly outOfMemory: string }

// Left is a buffer nothing else holds: write right after its bytes, first growing its Block in place or moving it.
const reuseBranch = ({ program, dispose, outOfMemory }: ConcatParts): string => {
  const resized = shapeOf(operation(program, "Alloc", "resize").type).result;
  const remapped = shapeOf(operation(program, "Alloc", "remap").type).result;
  return `if (left->header.references == 1 && left->header.dispose == ${dispose}) {
    LumoBuffer *buffer = (LumoBuffer *)left;
    if (buffer->block.length < length) {
      if (${allocCall(program, "resize", "buffer->block, 1, capacity")} == ${caseTag(program, resized, "Bool.true")}) { buffer->block.length = capacity; }
      else {
        ${remapped.native} moved = ${allocCall(program, "remap", "buffer->block, 1, capacity")};
        if (*(const int *)&moved == ${caseTag(program, remapped, "Option.none")}) { ${outOfMemory} }
        buffer->block = ${someBlock(remapped, "moved")};
        buffer->string.bytes = buffer->block.address;
      }
    }
    memcpy((char *)buffer->block.address + left->length, right->bytes, right->length);
    buffer->string.length = length;
    lumo_release(right);
    memcpy(output, &left, sizeof left);
    return;
  }`;
};
// Otherwise copy both into a new Block, which a new buffer cell owns with the allocator that gave it.
const copyBranch = ({ program, dispose, outOfMemory }: ConcatParts): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  return `${allocated.native} given = ${allocCall(program, "allocate", "capacity, 1")};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBuffer *buffer = lumo_allocate(sizeof *buffer, ${dispose});
  buffer->block = ${someBlock(allocated, "given")};
  memcpy(buffer->block.address, left->bytes, left->length);
  memcpy((char *)buffer->block.address + left->length, right->bytes, right->length);
  buffer->string.length = length; buffer->string.bytes = buffer->block.address;
  buffer->allocator = alloc; lumo_retain(alloc);
  lumo_release(left); lumo_release(right);
  LumoString *result = &buffer->string;
  memcpy(output, &result, sizeof result);`;
};

// The buffer's dispose function, which frees its Block through the allocator it kept, and the statements that report
// Running out of memory and perform Trap through the evidence slot `trapField`.
const concatParts = (program: Readonly<CProgram>, trapField: string): ConcatParts => {
  const trap = operation(program, "Trap", "trap");
  const dispose = program.fresh("dispose_buffer");
  program.define(`static void ${dispose}(LumoHeader *header) { LumoBuffer *buffer = (void *)header; struct lumo_cap_Alloc *alloc = buffer->allocator; ${allocCall(program, "free", "buffer->block, 1")}; lumo_release(alloc); }`);
  const outOfMemory = `fputs("lumo: out of memory\\n", stderr); struct lumo_cap_Trap *trap = evidence->${trapField}; trap->${trap.slot}(&(${shapeOf(trap.type).evidence}){0}, trap, trap->env.boundary); __builtin_unreachable();`;
  return { program, dispose, outOfMemory };
};

// Concat writes into left's bytes when left is a buffer nothing else holds; otherwise it copies both into a new Block.
// A buffer grows to at least twice its length, so appending in a loop copies each byte a bounded number of times.
const textCapability = (program: Readonly<CProgram>): readonly [string, string] => {
  const concat = operation(program, "Text", "concat");
  const shape = shapeOf(concat.type);
  const field = (capability: string): string => shape.effects.find((effect) => effect.capability === capability)?.field ?? "";
  const parts = concatParts(program, field("Trap"));
  const code = program.fresh("text_concat");
  program.define(`static ${resultC(shape)} ${code}(${signatureArguments(shape, "struct lumo_cap_Text *").join(", ")}) {
  LumoString *left; LumoString *right; memcpy(&left, arg_0, sizeof left); memcpy(&right, arg_1, sizeof right);
  struct lumo_cap_Alloc *alloc = evidence->${field("Alloc")};
  size_t length = left->length + right->length;
  size_t capacity = length < 2 * left->length ? 2 * left->length : length;
  ${reuseBranch(parts)}
  ${copyBranch(parts)}
}`);
  const cell = program.fresh("text_cell");
  program.define(`static struct lumo_cap_Text ${cell} = {.env = {.header = {0, sizeof(${cell}), NULL}}, .${concat.slot} = ${code}};`);
  const type = { kind: "name", name: "String", args: [], loc: { line: 1, column: 1 } } as const;
  return [capabilityKey(program.types.aliases, { capability: "Text", args: [type], loc: type.loc }), `&${cell}`];
};

export const textCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => [
  ...program.capabilities.has("Alloc") ? [["Alloc", allocCapability(program)] as const] : [],
  ...program.capabilities.has("Text") ? [textCapability(program)] : [],
];

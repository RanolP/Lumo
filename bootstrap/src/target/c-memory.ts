import { caseTag, cellCall, define, evidenceField, hasCap, operation, someBlock, staticClosure } from "#src/target/c-program.ts";
import { prototypeParameters, resultC, shapeOf } from "#src/target/c-types.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import { ownerFree } from "#src/target/c-text.ts";

// The C runtime's Memory: a Region is a LumoRegion cell whose header, capacity, claimed end and bytes share one Block
// From the Alloc its operation is handed, and whose header records that Alloc's Owner, as concat's Strings do.
// Indices out of range are preconditions core's callers check; breaking one traps, which zig cc's NDEBUG keeps unlike assert.

// The C function that makes a Region of at least `capacity` bytes with nothing claimed from the Alloc it is given, or
// Performs AllocError.out_of_memory. That returns only when its clause aborted, and then the maker returns NULL.
const regionMaker = (program: Readonly<CProgram>): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  const outOfMemory = `${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: "capacity" })}; return NULL;`;
  const name = program.types.fresh("region_new");
  define(program, `static LumoRegion *${name}(struct lumo_cap_Alloc *alloc, struct lumo_cap_Owner *owner, struct lumo_cap_AllocError *alloc_error, size_t capacity) {
  if (capacity > SIZE_MAX - sizeof(LumoRegion)) { ${outOfMemory} }
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: "sizeof(LumoRegion) + capacity, LUMO_CELL_ALIGN" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoRegion *region = block.address;
  *region = (LumoRegion){{LUMO_REFERENCE_ONE, NULL, {${ownerFree(program)}, owner}, block.length}, block.length - sizeof(LumoRegion), 0};
  lumo_retain(owner);
  return region;
}`);
  return name;
};

// The arguments a Region maker takes from an operation's evidence.
const allocating = (shape: CSignature): string => ["Alloc", "Owner", "AllocError"].map((capability) => evidenceField(shape, capability)).join(", ");

// The C function that traps unless an index is in range: Memory's own assert.
const within = "lumo_region_within";
type Body = (shape: CSignature) => string;
// Claim moves the claimed end in place when [start, start + len) ends there and the capacity has room; otherwise it
// Copies [start, start + len) to the front of a new Region of twice the bytes it needs and releases the old one. When
// That allocation aborts, claim releases the Region and returns; its caller sees the abort and uses no result.
const claimBody = (make: string): Body => (shape) => `LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2, extra = arg_3;
  ${within}(start <= region->claimed && length <= region->claimed - start);
  ${shape.result.native} result = {0};
  if (start + length == region->claimed && region->capacity - region->claimed >= extra) {
    region->claimed += extra; result.field_1 = region; result.field_2 = start; return result;
  }
  size_t need = extra > SIZE_MAX - length ? SIZE_MAX : length + extra;
  LumoRegion *moved = ${make}(${allocating(shape)}, need > SIZE_MAX / 2 ? SIZE_MAX : 2 * need);
  if (moved == NULL) { lumo_release(region); return result; }
  memcpy(moved + 1, (const unsigned char *)(region + 1) + start, length);
  moved->claimed = need;
  lumo_release(region);
  result.field_1 = moved; result.field_2 = 0; return result;`;
// Store and copy write only bytes before the claimed end, which the caller got from claim.
const storeBody: Body = (shape) => `${within}(arg_1 < arg_0->claimed);
  ((unsigned char *)(arg_0 + 1))[arg_1] = arg_2;
  ${shape.result.native} result = {0}; result.field_1 = arg_0; return result;`;
const copyBody: Body = (shape) => `${within}(arg_1 <= arg_0->claimed && arg_4 <= arg_0->claimed - arg_1);
  ${within}(arg_3 <= arg_2->claimed && arg_4 <= arg_2->claimed - arg_3);
  memmove((unsigned char *)(arg_0 + 1) + arg_1, (const unsigned char *)(arg_2 + 1) + arg_3, arg_4);
  lumo_release(arg_2);
  ${shape.result.native} result = {0}; result.field_1 = arg_0; return result;`;
const loadBody: Body = () => `${within}(arg_1 < arg_0->claimed); unsigned char value = ((const unsigned char *)(arg_0 + 1))[arg_1]; lumo_release(arg_0); return value;`;

// The bodies of Memory's operations; empty is a static cell of capacity 0, which no reference count reaches.
const bodies = (program: Readonly<CProgram>): Readonly<Record<string, Body>> => {
  const empty = program.types.fresh("region_empty");
  define(program, `static LumoRegion ${empty} = {{0}, 0, 0};`, `static void ${within}(bool in_range) { if (!in_range) { lumo_trap_reason = "region index out of range"; lumo_trap(); } }`);
  const make = regionMaker(program);
  return {
    empty: () => `return &${empty};`, region: (shape) => `return ${make}(${allocating(shape)}, arg_0);`,
    load: loadBody, claim: claimBody(make), store: storeBody, copy: copyBody,
  };
};

const memoryCell = (program: Readonly<CProgram>): string => {
  const slots = Object.entries(bodies(program)).map(([tag, body]: readonly [string, Body]) => {
    const info = operation(program, "Memory", tag);
    const shape = shapeOf(info.type);
    const code = program.types.fresh(`memory_${tag}`);
    define(program, `static ${resultC(shape)} ${code}(${prototypeParameters(shape).join(", ")}) { ${body(shape)} }`);
    return `.${info.slot} = ${staticClosure(program, code)}`;
  });
  const cell = program.types.fresh("memory_cell");
  define(program, `static struct lumo_cap_Memory ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
  return `&${cell}`;
};

const memoryCapabilities = (program: Readonly<CProgram>): readonly (readonly [string, string])[] => hasCap(program, "Memory") ? [["Memory", memoryCell(program)]] : [];

export { memoryCapabilities };

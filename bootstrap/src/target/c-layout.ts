import { abortC, returnC, shapeOf } from "#src/target/c-types.ts";
import { caseTag, cellCall, define, defineFunction, evidenceField, hasCap, operation, someBlock } from "#src/target/c-program.ts";
import type { CProgram } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { KeyedType } from "#src/lipir/syntax.ts";
import { allocFree } from "#src/target/c-text.ts";
import { expand } from "#src/lipir/types.ts";

// The C runtime's Layout[T] (lumo.typ Vec): a Region whose slots each hold a value of T, laid out by T's witness, which
// The Region records so that disposing it drops the values before its claimed end. One C body serves every T: each
// Instance is a static closure whose environment holds T's witness, and T's values move by address.

// The helpers every instance shares: a slot's address, the dispose that drops a Region's values, the static empty Region,
// Which no reference count reaches, and the maker of a Region of `count` slots, which performs AllocError.out_of_memory
// And gives no Region but the boundary when its clause aborts.
const shared = (program: Readonly<CProgram>): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  const outOfMemory = `return (LumoLayoutMade){NULL, ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: ["count"], read: "aborted" })}};`;
  define(program, `static size_t lumo_layout_stride(const LumoWitness *w) { return lumo_align(w->size, w->alignment); }
static unsigned char *lumo_layout_slot(LumoRegion *region, const LumoWitness *w, size_t at) { return (unsigned char *)(region + 1) + at * lumo_layout_stride(w); }
static LumoRegion lumo_layout_empty = {{0}, 0, 0, NULL};
typedef struct { LumoRegion *region; const LumoBoundary *aborted; } LumoLayoutMade;
static void lumo_layout_within(bool in_range) { if (!in_range) { lumo_trap_reason = "region index out of range"; lumo_trap(); } }
static void lumo_layout_dispose(LumoHeader *header) {
  LumoRegion *region = (LumoRegion *)header;
  for (size_t at = 0; at < region->claimed; at += 1) { region->layout->drop(region->layout, lumo_layout_slot(region, region->layout, at)); }
}`);
  const name = program.types.fresh("layout_region");
  define(program, `static LumoLayoutMade ${name}(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, const LumoWitness *w, size_t count) {
  size_t stride = lumo_layout_stride(w);
  if (stride != 0 && count > (SIZE_MAX - sizeof(LumoRegion)) / stride) { ${outOfMemory} }
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: ["sizeof(LumoRegion) + count * stride", "LUMO_CELL_ALIGN"], read: "value" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoRegion *region = block.address;
  *region = (LumoRegion){{LUMO_REFERENCE_ONE, lumo_layout_dispose, {${allocFree(program)}, alloc}, block.length}, count, 0, w};
  lumo_retain(alloc);
  return (LumoLayoutMade){region, NULL};
}
// The slots [start, start + length) of region, duplicated to the front of a new Region of count slots; region is released.
static LumoLayoutMade lumo_layout_move(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, const LumoWitness *w, LumoRegion *region, size_t start, size_t length, size_t count) {
  LumoLayoutMade moved = ${name}(alloc, alloc_error, w, count);
  if (moved.region != NULL) {
    for (size_t at = 0; at < length; at += 1) { w->dup(w, lumo_layout_slot(moved.region, w, at), lumo_layout_slot(region, w, start + at)); }
    moved.region->claimed = length;
  }
  lumo_release(region);
  return moved;
}`);
  return name;
};

type Body = (shape: CSignature) => string;
const witness = "const LumoWitness *w = ((const LumoEnv *)self)->types[0];";
// The arguments a Region maker takes from an operation's evidence.
const allocating = (shape: CSignature): string => ["Alloc", "AllocError"].map((capability) => evidenceField(shape, capability)).join(", ");
const unique = "(region->header.references & ~LUMO_FLAGS) == LUMO_REFERENCE_ONE";

// Region operations on the room around a slice, which allocate nothing.
const roomBodies: Readonly<Record<string, Body>> = {
  room: (shape) => `LumoRegion *region = arg_0; size_t room = arg_1 + arg_2 == region->claimed ? region->capacity - region->claimed : 0;
  lumo_release(region); ${returnC(shape, "room")}`,
  reclaim: (shape) => `${witness} LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start);
  if (region != &lumo_layout_empty && ${unique}) {
    for (size_t at = 0; at < region->claimed; at += 1) { if (at < start || at >= start + length) { w->drop(w, lumo_layout_slot(region, w, at)); } }
    if (start > 0) { memmove(lumo_layout_slot(region, w, 0), lumo_layout_slot(region, w, start), length * lumo_layout_stride(w)); }
    region->claimed = length; start = 0;
  }
  ${shape.result.native} result = {0}; result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")}`,
};
const bodies = (make: string): Readonly<Record<string, Body>> => ({
  ...roomBodies,
  empty: (shape) => returnC(shape, "&lumo_layout_empty"),
  region: (shape) => `${witness} LumoLayoutMade made = ${make}(${allocating(shape)}, w, arg_0);
  if (made.aborted != NULL) { ${abortC(shape, "made.aborted")} }
  ${returnC(shape, "made.region")}`,
  load: (shape) => `${witness} LumoRegion *region = arg_0;
  lumo_layout_within(arg_1 < region->claimed);
  w->dup(w, output, lumo_layout_slot(region, w, arg_1));
  lumo_release(region);
  ${returnC(shape, "")}`,
  // In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the slots move to the
  // Front of a new Region of twice the slots they need, or the operation returns the abort of that allocation.
  claim: (shape) => `${witness} LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2, extra = arg_3;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start);
  ${shape.result.native} result = {0};
  if (start + length == region->claimed && region->capacity - region->claimed >= extra) { region->claimed += extra; result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")} }
  size_t need = extra > SIZE_MAX / 2 - length ? SIZE_MAX / 2 : length + extra;
  LumoLayoutMade moved = lumo_layout_move(${allocating(shape)}, w, region, start, length, 2 * need);
  if (moved.aborted != NULL) { ${abortC(shape, "moved.aborted")} }
  moved.region->claimed = length + extra;
  result.field_1 = moved.region; result.field_2 = 0; ${returnC(shape, "result")}`,
  // The value moves into a slot claim gave, which holds none yet.
  store: (shape) => `${witness} LumoRegion *region = arg_0;
  lumo_layout_within(arg_1 < region->claimed);
  memcpy(lumo_layout_slot(region, w, arg_1), arg_2, w->size);
  ${shape.result.native} result = {0}; result.field_1 = region; ${returnC(shape, "result")}`,
  // Duplicates the n values of from at from_at into slots claim gave, which hold none yet.
  copy: (shape) => `${witness} LumoRegion *region = arg_0, *from = arg_2; size_t at = arg_1, from_at = arg_3, count = arg_4;
  lumo_layout_within(at <= region->claimed && count <= region->claimed - at);
  lumo_layout_within(from_at <= from->claimed && count <= from->claimed - from_at);
  if (w->dup == lumo_plain_dup) { memmove(lumo_layout_slot(region, w, at), lumo_layout_slot(from, w, from_at), count * lumo_layout_stride(w)); }
  else { for (size_t index = 0; index < count; index += 1) { w->dup(w, lumo_layout_slot(region, w, at + index), lumo_layout_slot(from, w, from_at + index)); } }
  lumo_release(from);
  ${shape.result.native} result = {0}; result.field_1 = region; ${returnC(shape, "result")}`,
  // In place when the caller holds the Region alone; otherwise the slice moves to a new Region of its own length first.
  replace: (shape) => `${witness} LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2, at = arg_3;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start && at < length);
  ${shape.result.native} result = {0};
  if (!(${unique})) {
    LumoLayoutMade moved = lumo_layout_move(${allocating(shape)}, w, region, start, length, length);
    if (moved.aborted != NULL) { w->drop(w, (void *)arg_4); ${abortC(shape, "moved.aborted")} }
    region = moved.region;
    start = 0;
  }
  unsigned char *slot = lumo_layout_slot(region, w, start + at);
  w->drop(w, slot);
  memcpy(slot, arg_4, w->size);
  result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")}`,
});

// The instance of each Layout[T] main's evidence names, by evidence key: a static closure per operation whose
// Environment holds T's witness, gathered in one cap cell.
const layoutCapabilities = (program: Readonly<CProgram>, evidence: KeyedType["type"]): readonly (readonly [string, string])[] => {
  const record = expand(program.types.declared, evidence);
  const entries = record.kind === "keyed" ? record.entries.flatMap((entry) => entry.type.kind === "cap" && entry.type.name === "Layout" ? [{ key: entry.key, element: entry.type.args[0] }] : []) : [];
  if (entries.length === 0 || !hasCap(program, "Layout")) { return []; }
  const operations = Object.entries(bodies(shared(program))).map(([tag, body]: readonly [string, Body]) => {
    const info = operation(program, "Layout", tag);
    const shape = shapeOf(info.type);
    const code = program.types.fresh(`layout_${tag}`);
    defineFunction(program, shape, { code, body: body(shape) });
    return { slot: info.slot, code };
  });
  return entries.map(({ key, element }: Readonly<(typeof entries)[number]>) => {
    const types = program.types.fresh("layout_types");
    const witnessOf = program.types.lower(element).witness ?? "&lumo_w_address";
    program.types.emitDeclaration(`static const LumoWitness *const ${types}[] = {${witnessOf}};`);
    const slots = operations.map(({ slot, code }: Readonly<(typeof operations)[number]>) => {
      const closure = program.types.fresh("layout_closure");
      program.types.emitDeclaration(`static LumoClosure ${closure};`);
      program.defineClosure(`static LumoClosure ${closure} = {.env = {.header = {0}, .type_count = 1, .types = ${types}}, .code = (void (*)(void))${code}};`);
      return `.${slot} = &${closure}`;
    });
    const cell = program.types.fresh("layout_cell");
    define(program, `static struct lumo_cap_Layout ${cell} = {.env = {.header = {0}}, ${slots.join(", ")}};`);
    return [key, `&${cell}`] as const;
  });
};

export { layoutCapabilities };

import type { CProgram, CapSlot } from "#src/target/c-program.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import { abortC, returnC, shapeOf } from "#src/target/c-types.ts";
import { capCell, capSlot, caseTag, cellCall, define, defineFunction, evidenceField, hasCap, operation, someBlock } from "#src/target/c-program.ts";
import { counting, generic } from "#src/target/c-values.ts";
import type { Count } from "#src/target/c-values.ts";
import type { KeyedType } from "#src/lipir/syntax.ts";
import { allocFree } from "#src/target/c-text.ts";

// The C runtime's Layout[T] (lumo.typ Vec): a Region whose slots each hold a value of T, which move by address. Each T
// Main's evidence names has operations of its own, which lay T's values out, copy and count them as T's C type does.
interface Element {
  readonly slot: (region: string, at: string) => string;
  readonly size: string;
  // Copies `count` values from one address to another, with the references they hold counted once more.
  readonly dup: (to: string, from: string, count: string) => string;
  readonly drop: (address: string) => string;
}
const elementOf = (program: Readonly<CProgram>, type: CType): Element => {
  if (generic(type)) {throw new Error(`internal error: main's evidence has a Layout of ${type.key}`);}
  const [pointer, size] = [`${type.native ?? ""} *`, `sizeof(${type.native ?? ""})`];
  const counted = (items: string, at: string, count: Count): string => counting(program.types, type, [`((${pointer})${items})[${at}]`, count]);
  return {
    size,
    slot: (region, at) => `((unsigned char *)((${pointer})(${region} + 1) + (${at})))`,
    dup: (to, from, count): string => {
      const retained = counted(to, "item", "lumo_retain");
      return `memmove(${to}, ${from}, ${count} * ${size});${retained === "" ? "" : ` for (size_t item = 0; item < ${count}; item += 1) { ${retained}}`}`;
    },
    drop: (address) => counted(address, "0", "lumo_release"),
  };
};

// What the Layouts of every element type share: the static empty Region, which no reference count reaches, and what making
// A Region gives.
const shared = `static LumoRegion lumo_layout_empty = {{0}, 0, 0};
typedef struct { LumoRegion *region; const LumoBoundary *aborted; } LumoLayoutMade;
static void lumo_layout_within(bool in_range) { if (!in_range) { lumo_trap_reason = "region index out of range"; lumo_trap(); } }`;

interface Makers { readonly region: string; readonly move: string }
// The C functions that make a Region: of `count` slots, which performs AllocError.out_of_memory and gives no Region but
// The boundary when its clause aborts, and of the slots of another. Disposing it drops the values before its claimed end.
const makers = (program: Readonly<CProgram>, element: Element): Makers => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  const outOfMemory = `return (LumoLayoutMade){NULL, ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: ["count"], read: "aborted" })}};`;
  const [dispose, region, move] = ["layout_dispose", "layout_region", "layout_move"].map((name) => program.types.fresh(name));
  define(program, `static void ${dispose}(LumoHeader *header) {
  LumoRegion *region = (LumoRegion *)header;
  for (size_t at = 0; at < region->claimed; at += 1) { unsigned char *slot = ${element.slot("region", "at")}; (void)slot; ${element.drop("slot")} }
}
static LumoLayoutMade ${region}(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, size_t count) {
  if (count > (SIZE_MAX - sizeof(LumoRegion)) / ${element.size}) { ${outOfMemory} }
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: [`sizeof(LumoRegion) + count * ${element.size}`, "LUMO_CELL_ALIGN"], read: "value" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoRegion *region = block.address;
  *region = (LumoRegion){{LUMO_REFERENCE_ONE, ${dispose}, {${allocFree(program)}, alloc}, block.length}, count, 0};
  lumo_retain(alloc);
  return (LumoLayoutMade){region, NULL};
}
// The slots [start, start + length) of region, duplicated to the front of a new Region of count slots; region is released.
static LumoLayoutMade ${move}(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, LumoRegion *region, size_t start, size_t length, size_t count) {
  LumoLayoutMade moved = ${region}(alloc, alloc_error, count);
  if (moved.region != NULL) {
    ${element.dup(element.slot("moved.region", "0"), element.slot("region", "start"), "length")}
    moved.region->claimed = length;
  }
  lumo_release(region);
  return moved;
}`);
  return { region, move };
};

type Body = (shape: CSignature) => string;
// The arguments a Region maker takes from an operation's evidence.
const allocating = (shape: CSignature): string => ["Alloc", "AllocError"].map((capability) => evidenceField(shape, capability)).join(", ");
const unique = "(region->header.references & ~LUMO_FLAGS) == LUMO_REFERENCE_ONE";

// Region operations on the room around a slice, which allocate nothing.
const roomBodies = (element: Element): Readonly<Record<string, Body>> => ({
  room: (shape) => `LumoRegion *region = arg_0; ${returnC(shape, "arg_1 + arg_2 == region->claimed ? region->capacity - region->claimed : 0")}`,
  reclaim: (shape) => `LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start);
  if (region != &lumo_layout_empty && ${unique}) {
    for (size_t at = 0; at < region->claimed; at += 1) { if (at < start || at >= start + length) { unsigned char *slot = ${element.slot("region", "at")}; (void)slot; ${element.drop("slot")} } }
    if (start > 0) { memmove(${element.slot("region", "0")}, ${element.slot("region", "start")}, length * ${element.size}); }
    region->claimed = length; start = 0;
  }
  ${shape.result.native} result = {0}; result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")}`,
});
const bodies = ({ region, move }: Makers, element: Element): Readonly<Record<string, Body>> => ({
  ...roomBodies(element),
  empty: (shape) => returnC(shape, "&lumo_layout_empty"),
  region: (shape) => `LumoLayoutMade made = ${region}(${allocating(shape)}, arg_0);
  if (made.aborted != NULL) { ${abortC(shape, "made.aborted")} }
  ${returnC(shape, "made.region")}`,
  load: (shape) => `LumoRegion *region = arg_0;
  lumo_layout_within(arg_1 < region->claimed);
  ${element.dup("((unsigned char *)output)", element.slot("region", "arg_1"), "1")}
  ${returnC(shape, "")}`,
  // In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the slots move to the
  // Front of a new Region of twice the slots they need, or the operation returns the abort of that allocation.
  claim: (shape) => `LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2, extra = arg_3;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start);
  ${shape.result.native} result = {0};
  if (start + length == region->claimed && region->capacity - region->claimed >= extra) { region->claimed += extra; result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")} }
  size_t need = extra > SIZE_MAX / 2 - length ? SIZE_MAX / 2 : length + extra;
  LumoLayoutMade moved = ${move}(${allocating(shape)}, region, start, length, 2 * need);
  if (moved.aborted != NULL) { ${abortC(shape, "moved.aborted")} }
  moved.region->claimed = length + extra;
  result.field_1 = moved.region; result.field_2 = 0; ${returnC(shape, "result")}`,
  // The value moves into a slot claim gave, which holds none yet.
  store: (shape) => `LumoRegion *region = arg_0;
  lumo_layout_within(arg_1 < region->claimed);
  memcpy(${element.slot("region", "arg_1")}, arg_2, ${element.size});
  ${shape.result.native} result = {0}; result.field_1 = region; ${returnC(shape, "result")}`,
  // Duplicates the n values of from at from_at into slots claim gave, which hold none yet.
  copy: (shape) => `LumoRegion *region = arg_0, *from = arg_2; size_t at = arg_1, from_at = arg_3, count = arg_4;
  lumo_layout_within(at <= region->claimed && count <= region->claimed - at);
  lumo_layout_within(from_at <= from->claimed && count <= from->claimed - from_at);
  ${element.dup(element.slot("region", "at"), element.slot("from", "from_at"), "count")}
  lumo_release(from);
  ${shape.result.native} result = {0}; result.field_1 = region; ${returnC(shape, "result")}`,
  // In place when the caller holds the Region alone; otherwise the slice moves to a new Region of its own length first.
  replace: (shape) => `LumoRegion *region = arg_0; size_t start = arg_1, length = arg_2, at = arg_3;
  lumo_layout_within(start <= region->claimed && length <= region->claimed - start && at < length);
  ${shape.result.native} result = {0};
  if (!(${unique})) {
    LumoLayoutMade moved = ${move}(${allocating(shape)}, region, start, length, length);
    if (moved.aborted != NULL) { ${element.drop("(void *)arg_4")} ${abortC(shape, "moved.aborted")} }
    region = moved.region;
    start = 0;
  }
  unsigned char *slot = ${element.slot("region", "start + at")};
  ${element.drop("slot")}
  memcpy(slot, arg_4, ${element.size});
  result.field_1 = region; result.field_2 = start; ${returnC(shape, "result")}`,
});

// The operations that only read the Region they take.
const reads = new Set(["load", "room"]);
// An operation of a Layout as a C function. As a value, which owns its operands, one that only reads the Region gives it
// Up after.
const operationSlot = (program: Readonly<CProgram>, tag: string, body: Body): CapSlot => {
  const info = operation(program, "Layout", tag);
  const shape = shapeOf(info.type);
  const [code, reading] = [`layout_${tag}`, "layout_reading"].map((name) => program.types.fresh(name));
  defineFunction(program, shape, { code: reads.has(tag) ? reading : code, body: body(shape) });
  if (!reads.has(tag)) {return capSlot(program, info.slot, code);}
  const passed = ["self", "evidence", ...shape.types.map((_type, index) => `type_${index}`), ...generic(shape.result) ? ["output"] : [], ...shape.parameters.map((_type, index) => `arg_${index}`)];
  const kept = generic(shape.result) ? "" : `${shape.result.native} result = `;
  defineFunction(program, shape, { code, body: `${kept}${reading}(${passed.join(", ")}); lumo_release(arg_0); ${returnC(shape, "result")}` });
  return { ...capSlot(program, info.slot, code), reading };
};
const operationsFor = (program: Readonly<CProgram>, element: Element): readonly CapSlot[] => Object.entries(bodies(makers(program, element), element)).map(([tag, body]: readonly [string, Body]) => operationSlot(program, tag, body));

// The instance of each Layout[T] main requires, by evidence key: a static closure per operation, gathered in one cap cell.
const layoutCapabilities = (program: Readonly<CProgram>, required: readonly KeyedType[]): readonly (readonly [string, string])[] => {
  const entries = [...new Map(required.flatMap(({ key, type }) => type.kind === "cap" && type.name === "Layout" ? [[key, { key, element: type.args[0] }]] : [])).values()];
  if (entries.length === 0 || !hasCap(program, "Layout")) { return []; }
  define(program, shared);
  return entries.map(({ key, element }: Readonly<(typeof entries)[number]>) => {
    const slots = operationsFor(program, elementOf(program, program.types.lower(element)));
    return [key, capCell(program, "Layout", { name: program.types.fresh("layout_cell"), slots })] as const;
  });
};

export { layoutCapabilities };

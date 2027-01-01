import type { CProgram, CapSlot } from "#src/target/c-program.ts";
import type { KeyedType, Type, TypeDeclaration } from "#src/lipir/syntax.ts";
import { abortC, returnC, shapeOf } from "#src/target/c-types.ts";
import { capCell, capSlot, caseTag, cellCall, define, defineFunction, evidenceField, hasCap, operation, someBlock } from "#src/target/c-program.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { Slots } from "#src/target/c-slots.ts";
import { allocFree } from "#src/target/c-text.ts";
import { generic } from "#src/target/c-values.ts";
import { operationReads } from "#src/lipir/reads.ts";
import { passed } from "#src/target/c-operands.ts";
import { slotsOf } from "#src/target/c-slots.ts";
import { targetTypeName } from "#src/types/target-types.ts";

// C's implementation of core's Array[T] and ByteArray (lumo.typ Vec): what their Vec and Bytes are, and their operations.
// Both share a counted Region. A Vec is the first `length` slots of one and a Bytes the slots [start, start + length);
// What the Region holds past them another holder claimed, or nobody did.

const region: Type = { kind: "builtin", name: "Region" };
const size: Type = { kind: "int", name: "usize" };
/**
 * The types C gives core's caps, as LIPIR declares them.
 */
const cActuals: readonly TypeDeclaration[] = [
  { name: targetTypeName("Array", "Vec"), parameters: ["T"], body: { kind: "record", items: [region, size] } },
  { name: targetTypeName("ByteArray", "Bytes"), parameters: [], body: { kind: "record", items: [region, size, size] } },
];

// What the arrays of every element type share: the static empty Region, which no reference count reaches, and what making
// A Region gives.
const shared = `static LumoRegion lumo_array_empty = {{0}, 0, 0};
typedef struct { LumoRegion *region; const LumoBoundary *aborted; } LumoArrayMade;
static void lumo_array_within(bool in_range) { if (!in_range) { lumo_trap_reason = "index out of range"; lumo_trap(); } }
static size_t lumo_array_twice(size_t length, size_t extra) { return extra > SIZE_MAX / 4 - length ? SIZE_MAX / 2 : 2 * (length + extra); }
static unsigned char *lumo_array_slots(LumoRegion *region) { return (unsigned char *)(region + 1); }
static bool lumo_array_alone(LumoRegion *region) { return (region->header.references & ~LUMO_FLAGS) == LUMO_REFERENCE_ONE; }`;

// A C function that makes a Region of `count` slots, which performs AllocError.out_of_memory and gives no Region but the
// Boundary when its clause aborts. Disposing the Region drops the values before its claimed end.
const makeRegion = (program: Readonly<CProgram>, slots: Slots): string => {
  const allocated = shapeOf(operation(program, "Alloc", "allocate").type).result;
  const outOfMemory = `return (LumoArrayMade){NULL, ${cellCall(program, ["AllocError", "out_of_memory"], { cell: "alloc_error", args: ["count"], read: "aborted" })}};`;
  const [dispose, make] = ["array_dispose", "array_region"].map((name) => program.types.fresh(name));
  const drop = slots.drop("lumo_array_slots(region)", "at");
  if (drop !== "") { define(program, `static void ${dispose}(LumoHeader *header) { LumoRegion *region = (LumoRegion *)header; for (size_t at = 0; at < region->claimed; at += 1) { ${drop} } }`); }
  define(program, `static LumoArrayMade ${make}(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, size_t count) {
  if (${slots.tooMany("count")}) { ${outOfMemory} }
  ${allocated.native} given = ${cellCall(program, ["Alloc", "allocate"], { cell: "alloc", args: [`sizeof(LumoRegion) + ${slots.size("count")}`, "LUMO_CELL_ALIGN"], read: "value" })};
  if (*(const int *)&given == ${caseTag(program, allocated, "Option.none")}) { ${outOfMemory} }
  LumoBlock block = ${someBlock(allocated, "given")};
  LumoRegion *region = block.address;
  *region = (LumoRegion){{LUMO_REFERENCE_ONE, ${drop === "" ? "NULL" : dispose}, {${allocFree(program)}, alloc}, block.length}, count, 0};
  lumo_retain(alloc);
  return (LumoArrayMade){region, NULL};
}`);
  return make;
};

// A C function that moves the `length` slots from `start` to a new Region's first, and gives up the old one. Arrays move
// Rarely, so it stays out of the operations, which then are small enough to inline where they are called.
const makeMove = (program: Readonly<CProgram>, make: string, copy: string): string => {
  const name = program.types.fresh("array_move");
  define(program, `__attribute__((cold, noinline)) static LumoArrayMade ${name}(struct lumo_cap_Alloc *alloc, struct lumo_cap_AllocError *alloc_error, LumoRegion *region, size_t start, size_t length, size_t count) {
  LumoArrayMade moved = ${make}(alloc, alloc_error, count); (void)start;
  if (moved.aborted == NULL) { ${copy} moved.region->claimed = length; }
  lumo_release(region);
  return moved;
}`);
  return name;
};

type Body = (shape: CSignature) => string;
type Bodies = Readonly<Record<string, Body>>;
// The arguments a Region maker takes from an operation's evidence.
const allocating = (shape: CSignature): string => ["Alloc", "AllocError"].map((capability) => evidenceField(shape, capability)).join(", ");
const slotsIn = (name: string): string => `lumo_array_slots(${name})`;

const vecBodies = (program: Readonly<CProgram>, element: Type): Bodies => {
  const slots = slotsOf(program, program.types.lower(element));
  const make = makeRegion(program, slots);
  const vec = program.types.lower({ kind: "named", name: targetTypeName("Array", "Vec"), args: [element] }).native ?? "";
  const moving = makeMove(program, make, slots.copyFirst(slotsIn("moved.region"), slotsIn("region"), "length"));
  // The array in a Region of its own, or the abort of its allocation, with which the operation gives up its value too.
  const move = (shape: CSignature, count: string, value: string): string => `LumoArrayMade moved = ${moving}(${allocating(shape)}, region, 0, length, ${count});
    if (moved.aborted != NULL) { ${slots.drop(value, "0")} ${abortC(shape, "moved.aborted")} }
    region = moved.region;`;
  const changed = (shape: CSignature, length: string): string => `${shape.result.native} result = {0}; result.field_1 = (${vec}){region, ${length}}; ${returnC(shape, "result")}`;
  return {
    empty: (shape) => returnC(shape, `(${vec}){&lumo_array_empty, 0}`),
    with_room: (shape) => `LumoArrayMade made = ${make}(${allocating(shape)}, arg_0);
  if (made.aborted != NULL) { ${abortC(shape, "made.aborted")} }
  ${returnC(shape, `(${vec}){made.region, 0}`)}`,
    len: (shape) => returnC(shape, "arg_0.field_1"),
    load: (shape) => `lumo_array_within(arg_1 < arg_0.field_1); ${slots.load("output", slotsIn("arg_0.field_0"), "arg_1")} ${returnC(shape, "")}`,
    // In place when the caller holds the Region alone.
    replace: (shape) => `LumoRegion *region = arg_0.field_0; size_t length = arg_0.field_1;
  lumo_array_within(arg_1 < length);
  if (!lumo_array_alone(region)) {
    ${move(shape, "length", "arg_2")}
  }
  ${slots.drop(slotsIn("region"), "arg_1")} ${slots.store(slotsIn("region"), "arg_1", "arg_2")}
  ${changed(shape, "length")}`,
    // In place when nobody claimed the next slot and there is one, whoever else holds the Region.
    push: (shape) => `LumoRegion *region = arg_0.field_0; size_t length = arg_0.field_1;
  if (region->claimed != length || region->capacity == length) {
    ${move(shape, "lumo_array_twice(length, 1)", "arg_1")}
  }
  ${slots.store(slotsIn("region"), "length", "arg_1")} region->claimed = length + 1;
  ${changed(shape, "length + 1")}`,
  };
};

const byteBodies = (program: Readonly<CProgram>): Bodies => {
  const make = makeRegion(program, slotsOf(program, program.types.lower({ kind: "int", name: "u8" })));
  const bytes = program.types.lower({ kind: "named", name: targetTypeName("ByteArray", "Bytes"), args: [] }).native ?? "";
  const move = makeMove(program, make, `memcpy(${slotsIn("moved.region")}, ${slotsIn("region")} + start, length);`);
  const taken = "LumoRegion *region = arg_0.field_0; size_t start = arg_0.field_1, length = arg_0.field_2;";
  const changed = (shape: CSignature, length: string): string => `${shape.result.native} result = {0}; result.field_1 = (${bytes}){region, start, ${length}}; ${returnC(shape, "result")}`;
  const claim = (shape: CSignature, extra: string, abandon = ""): string => `if (region->claimed != start + length || region->capacity - region->claimed < ${extra}) {
    LumoArrayMade moved = ${move}(${allocating(shape)}, region, start, length, lumo_array_twice(length, ${extra}));
    if (moved.aborted != NULL) { ${abandon}${abortC(shape, "moved.aborted")} }
    region = moved.region; start = 0;
  }
  region->claimed = start + length + ${extra};`;
  return {
    empty: (shape) => returnC(shape, `(${bytes}){&lumo_array_empty, 0, 0}`),
    with_room: (shape) => `LumoArrayMade made = ${make}(${allocating(shape)}, arg_0);
  if (made.aborted != NULL) { ${abortC(shape, "made.aborted")} }
  ${returnC(shape, `(${bytes}){made.region, 0, 0}`)}`,
    len: (shape) => returnC(shape, "arg_0.field_2"),
    load: (shape) => `lumo_array_within(arg_1 < arg_0.field_2); ${returnC(shape, `${slotsIn("arg_0.field_0")}[arg_0.field_1 + arg_1]`)}`,
    slice: (shape) => `lumo_array_within(arg_1 <= arg_2 && arg_2 <= arg_0.field_2); ${returnC(shape, `(${bytes}){arg_0.field_0, arg_0.field_1 + arg_1, arg_2 - arg_1}`)}`,
    room: (shape) => returnC(shape, "arg_0.field_1 + arg_0.field_2 == arg_0.field_0->claimed ? arg_0.field_0->capacity - arg_0.field_0->claimed : 0"),
    reclaim: (shape) => `${taken}
  if (region != &lumo_array_empty && lumo_array_alone(region)) {
    if (start > 0) { memmove(${slotsIn("region")}, ${slotsIn("region")} + start, length); }
    region->claimed = length; start = 0;
  }
  ${changed(shape, "length")}`,
    push: (shape) => `${taken}
  ${claim(shape, "1")}
  ${slotsIn("region")}[start + length] = arg_1;
  ${changed(shape, "length + 1")}`,
    append: (shape) => `${taken} size_t extra = arg_1.field_2;
  ${claim(shape, "extra", "lumo_release(arg_1.field_0); ")}
  memcpy(${slotsIn("region")} + start + length, ${slotsIn("arg_1.field_0")} + arg_1.field_1, extra);
  lumo_release(arg_1.field_0);
  ${changed(shape, "length + extra")}`,
  };
};

// What an operation is emitted from: its cap and name, and the C of its body.
interface Emitted { readonly capability: string; readonly tag: string; readonly body: Body }
// Whether an operation only reads the array it takes, which a caller then keeps.
const onlyReads = (program: Readonly<CProgram>, { capability, tag }: Emitted): boolean => {
  const reading = program.lipir.caps.filter((cap) => cap.name === capability).flatMap((cap) => operationReads(cap));
  return reading.some(([name]: readonly [string, unknown]) => name === `${capability}.${tag}`);
};
// The body of an operation as a value, which owns its operands: `reading` only reads the array, which is given up after.
const releasing = (shape: CSignature, reading: string): string => {
  const handed = ["self", "evidence", ...shape.types.map((_type, index) => `type_${index}`), ...generic(shape.result) ? ["output"] : [], ...shape.parameters.flatMap((type, index) => passed(type, `arg_${index}`))];
  const kept = generic(shape.result) ? "" : `${shape.result.native} result = `;
  return `${kept}${reading}(${handed.join(", ")}); lumo_release(arg_0.field_0); ${returnC(shape, "result")}`;
};
// An operation as a C function, and as another that only reads, where it does.
const operationSlot = (program: Readonly<CProgram>, emitted: Emitted): CapSlot => {
  const { slot, type } = operation(program, emitted.capability, emitted.tag);
  const shape = shapeOf(type);
  const code = program.types.fresh(`array_${emitted.tag}`);
  const reading = onlyReads(program, emitted) ? program.types.fresh("array_reading") : undefined;
  defineFunction(program, shape, { code: reading ?? code, body: emitted.body(shape) });
  if (reading === undefined) { return capSlot(program, slot, code); }
  defineFunction(program, shape, { code, body: releasing(shape, reading) });
  return { ...capSlot(program, slot, code), reading };
};

// The instance of each Array[T] main requires and of ByteArray, by evidence key: a static closure per operation, gathered
// In one cap cell.
const arrayCapabilities = (program: Readonly<CProgram>, required: readonly KeyedType[]): readonly (readonly [string, string])[] => {
  const entries = [...new Map(required.flatMap(({ key, type }) => type.kind === "cap" && (type.name === "Array" || type.name === "ByteArray") && hasCap(program, type.name) ? [[key, { key, type }]] : [])).values()];
  if (entries.length === 0) { return []; }
  define(program, shared);
  return entries.map(({ key, type }: Readonly<(typeof entries)[number]>) => {
    const bodies = type.name === "Array" ? vecBodies(program, type.args[0]) : byteBodies(program);
    const slots = Object.entries(bodies).map(([tag, body]: readonly [string, Body]) => operationSlot(program, { capability: type.name, tag, body }));
    return [key, capCell(program, type.name, { name: program.types.fresh("array_cell"), slots })] as const;
  });
};

export { arrayCapabilities, cActuals };

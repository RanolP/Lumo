// A Region of Layout[T] on the JavaScript target (lumo.typ Vec): a version of one shared array, a Uint8Array when T is
// U8, else an array with one value per slot. The root version holds the array; any other holds the difference that turns
// The next version back into it, so replace writes in place and an older version still reads its own values.
interface Slots {
  readonly length: number;
  readonly [index: number]: unknown;
  readonly slice: (from: number, end: number) => Slots;
}
// The array and its claimed end, which every version shares and claim moves in place.
interface Store { readonly bytes: Slots; readonly claimed: number }
interface Diff { readonly at: number; readonly old: unknown; readonly next: Region }
interface Region { readonly store: Store; readonly diff: Diff | undefined }
// A usize arrives as a number, or as a bigint where usize is 64 bits; a result keeps the kind of its operand.
type Size = number | bigint;
// The abort AllocError's clause returns in place of a Region; a Region is never an array.
type Aborted = readonly unknown[];
type Capabilities = () => readonly [unknown, { readonly out_of_memory: (capabilities: unknown, size: Size) => Aborted }];
interface LayoutHandler {
  readonly empty: () => Region;
  readonly region: (capabilities: Capabilities, count: Size, of: unknown) => Region | Aborted;
  readonly load: (...args: readonly [unknown, Region, Size]) => unknown;
  readonly claim: (...args: readonly [Capabilities, Region, Size, Size, Size, unknown]) => [[], Region, Size] | Aborted;
  readonly store: (...args: readonly [unknown, Region, Size, unknown]) => [[], Region];
  readonly copy: (...args: readonly [unknown, Region, Size, Region, Size, Size, unknown]) => [[], Region];
  readonly replace: (...args: readonly [Capabilities, Region, Size, Size, Size, unknown]) => [[], Region, Size];
  readonly room: (...args: readonly [unknown, Region, Size, Size, unknown]) => Size;
  readonly reclaim: (...args: readonly [unknown, Region, Size, Size, unknown]) => [[], Region, Size];
}

// The same objects where they are written: a Store by the operation that owns the slots it writes, and a Region when
// Another version becomes the root.
interface OpenStore { readonly bytes: Record<number, unknown>; claimed: number }
interface OpenRegion { diff: Diff | undefined }

// Undoes a difference between node and the root next: node becomes the root, and next records what it held.
const undo = (node: Region, { at, old, next }: Diff): void => {
  const [left, root, store]: readonly [OpenRegion, OpenRegion, OpenStore] = [next, node, node.store];
  left.diff = { at, old: store.bytes[at], next: node };
  store.bytes[at] = old;
  root.diff = undefined;
};
// Makes region the root: each difference is undone, from the root back to region.
const reroot = (region: Region): Store => {
  if (region.diff === undefined) { return region.store; }
  const path: (readonly [Region, Diff])[] = [];
  for (let node = region; node.diff !== undefined; node = node.diff.next) { path.push([node, node.diff]); }
  for (const [node, diff] of path.toReversed()) { undo(node, diff); }
  return region.store;
};
const within = (condition: boolean): void => { if (!condition) { throw new Error("lumo: region index out of range"); } };
// The values of the slots [from, from + length) of region.
const read = (region: Region, from: number, length: number): Slots => {
  const store = reroot(region);
  within(from + length <= store.claimed);
  return store.bytes.slice(from, from + length);
};
// Writes the length values of `values` from `from` on to the slots of store from `to` on, which its caller claimed. No
// Other version reads those slots, so the write leaves no difference. Slots of one array may overlap, so they move from
// The side that does not overwrite the ones still to move.
const move = (store: Store, to: number, { values, from, length }: { readonly values: Slots; readonly from: number; readonly length: number }): void => {
  const { bytes }: OpenStore = store;
  const bulk = 32;
  if (length >= bulk && bytes instanceof Uint8Array && values instanceof Uint8Array) { bytes.set(values.subarray(from, from + length), to); }
  else if (to <= from) { for (let index = 0; index < length; index += 1) { bytes[to + index] = values[from + index]; } }
  else { for (let index = length - 1; index >= 0; index -= 1) { bytes[to + index] = values[from + index]; } }
};
// A usize of the kind another has.
const sized = (like: Size, value: number): Size => typeof like === "bigint" ? BigInt(value) : value;
// Where an operation allocates: what it is handed, and whether the slots are bytes.
interface Site { readonly bytes: boolean; readonly capabilities: Capabilities }
// A new Region of count slots whose first claimed slots are claimed.
const blank = (bytes: boolean, count: number, claimed: number): Region => ({ store: { bytes: bytes ? new Uint8Array(count) : Array.from({ length: count }), claimed }, diff: undefined });
// The same, or the abort AllocError's clause returns when there is no memory for it.
const fresh = ({ bytes, capabilities }: Site, count: number, claimed: number): Region | Aborted => {
  try { return blank(bytes, count, claimed); } catch { return capabilities()[1].out_of_memory(capabilities, count); }
};
// The slots [from, from + length) of store at the front of a new Region with room for twice the need of them.
const grown = (site: Site, store: Store, { from, length, need }: { readonly from: number; readonly length: number; readonly need: number }): Region | Aborted => {
  const growth = 2;
  const made = fresh(site, growth * need, need);
  if ("store" in made) { move(made.store, 0, { values: store.bytes, from, length }); }
  return made;
};
// In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the slots move.
const claiming = (bytes: boolean): LayoutHandler["claim"] => (...[capabilities, region, start, len, extra]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] | Aborted => {
  const from = Number(start);
  const [length, need] = [Number(len), Number(len) + Number(extra)];
  const store: OpenStore = reroot(region);
  within(from + length <= store.claimed);
  if (from + length === store.claimed && region.store.bytes.length - from >= need) { store.claimed = from + need; return [[], region, start]; }
  const made = grown({ bytes, capabilities }, region.store, { from, length, need });
  return "store" in made ? [[], made, sized(start, 0)] : made;
};
// Region and from may be two versions of one array, of which only one is the root at a time: then the source is read
// Before region is rerooted.
const copy = (...[, region, at, from, fromAt, count]: readonly [unknown, Region, Size, Region, Size, Size, unknown]): [[], Region] => {
  const target = Number(at);
  const source = Number(fromAt);
  const length = Number(count);
  const versions = from !== region && from.store === region.store;
  const values = versions ? read(from, source, length) : reroot(from).bytes;
  const store = reroot(region);
  within(source + length <= from.store.claimed && target + length <= store.claimed);
  move(store, target, { values, from: versions ? 0 : source, length });
  return [[], region];
};
// Writes in place and returns a new root; region becomes the difference back to it.
const replace = (...[, region, start, len, at, value]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] => {
  const slot = Number(start) + Number(at);
  const old: OpenRegion = region;
  const store: OpenStore = reroot(region);
  within(Number(start) + Number(len) <= store.claimed && Number(at) < Number(len));
  const made: Region = { store: region.store, diff: undefined };
  old.diff = { at: slot, old: store.bytes[slot], next: made };
  store.bytes[slot] = value;
  return [[], made, start];
};
// How many slots claim can add to [start, start + len) in place.
const room = (...[, { store }, start, len]: readonly [unknown, Region, Size, Size, unknown]): Size => sized(start, Number(start) + Number(len) === store.claimed ? store.bytes.length - store.claimed : 0);
// The slots kept move to a new Region of the same size, since whether something else holds this one is not known here.
const reclaiming = (bytes: boolean): LayoutHandler["reclaim"] => (...[, region, start, len]: readonly [unknown, Region, Size, Size, unknown]): [[], Region, Size] => {
  const from = Number(start);
  const length = Number(len);
  const store = reroot(region);
  within(from + length <= store.claimed);
  const kept = blank(bytes, store.bytes.length, length);
  move(kept.store, 0, { values: store.bytes, from, length });
  return [[], kept, sized(start, 0)];
};

// JavaScript holds no reference counts, so replace cannot tell a Region its caller holds alone; rerooting gives the same
// Values without them. An operation on numbers and one on other values run in code of their own (javascript-given.ts).
const layoutRuntime = (bytes: boolean): LayoutHandler => {
  const empty = blank(bytes, 0, 0);
  return {
    empty: (): Region => empty,
    region: (capabilities: Capabilities, count: Size): Region | Aborted => fresh({ bytes, capabilities }, Number(count), 0),
    load: (_capabilities: unknown, region: Region, at: Size): unknown => {
      const slot = Number(at);
      const store = reroot(region);
      within(slot < store.claimed);
      return store.bytes[slot];
    },
    claim: claiming(bytes),
    store: (...[, region, at, value]: readonly [unknown, Region, Size, unknown]): [[], Region] => {
      const slot = Number(at);
      const store: OpenStore = reroot(region);
      within(slot < store.claimed);
      store.bytes[slot] = value;
      return [[], region];
    },
    copy,
    replace,
    room,
    reclaim: reclaiming(bytes),
  };
};

interface TextHandler {
  readonly concat: (capabilities: unknown, left: string, right: string) => string;
  readonly utf8_len: (capabilities: unknown, text: string) => Size;
  readonly encode: (capabilities: unknown, text: string) => Region;
  readonly decode: (...args: readonly [unknown, Region, Size, Size]) => string;
}
// The Text of String on the JavaScript target: Strings are JavaScript strings, so concat is +, and UTF-8 goes through
// TextEncoder and TextDecoder, which drops a U+FEFF at the start unless ignoreBOM is set. A Region encode makes is a root
// Holding exactly the bytes. utf8_len gives a bigint where usize is 64 bits.
const textRuntime = (wide: boolean): TextHandler => ({
  concat: (_capabilities: unknown, left: string, right: string): string => left + right,
  utf8_len: (_capabilities: unknown, text: string): Size => {
    const { length } = new TextEncoder().encode(text);
    return wide ? BigInt(length) : length;
  },
  encode: (_capabilities: unknown, text: string): Region => {
    const bytes = new TextEncoder().encode(text);
    return { store: { bytes, claimed: bytes.length }, diff: undefined };
  },
  decode: (...[, region, start, len]: readonly [unknown, Region, Size, Size]): string => {
    const bytes = Uint8Array.from(read(region, Number(start), Number(len)), Number);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  },
});

// The factories as source an emitted module embeds, with the functions they call, since they can reach nothing outside.
const shared = `const undo = ${undo.toString()}; const reroot = ${reroot.toString()}; const within = ${within.toString()}; const read = ${read.toString()};`;
const moving = `const move = ${move.toString()}; const sized = ${sized.toString()}; const blank = ${blank.toString()}; const fresh = ${fresh.toString()}; const grown = ${grown.toString()}; const claiming = ${claiming.toString()}; const copy = ${copy.toString()}; const replace = ${replace.toString()}; const room = ${room.toString()}; const reclaiming = ${reclaiming.toString()};`;
const layoutSource = `((bytes) => { ${shared} ${moving} return (${layoutRuntime.toString()})(bytes); })`;
const textSource = `((wide) => { ${shared} return (${textRuntime.toString()})(wide); })`;

export { layoutSource, read, reroot, sized, textSource };
export type { Region, Size };

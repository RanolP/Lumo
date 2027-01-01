// The Regions JavaScript's Vec and Bytes are slices of (lumo.typ 타겟이 정하는 타입): a version of one shared array, a Uint8Array
// When the elements are u8, else an array with one value per slot. The root version holds the array; any other holds the
// Difference that turns the next version back into it, so replace writes in place and an older version still reads its own
// Values.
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
// Core's Vec, the first $len slots of its Region, and its Bytes, the slots [$start, $start + $len).
interface Vec { readonly $region: Region; readonly $len: Size }
interface Bytes { readonly $region: Region; readonly $start: Size; readonly $len: Size }
// The abort AllocError's clause returns in place of a value; a Region is never an array.
type Aborted = readonly unknown[];
type Capabilities = () => readonly [unknown, { readonly out_of_memory: (capabilities: unknown, size: Size) => Aborted }];
// What an operation that changes an array gives: its own result, which is none, and the array as it is after.
type Changed<Items> = readonly [readonly [], Items] | Aborted;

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
const within = (condition: boolean): void => { if (!condition) { throw new Error("lumo: index out of range"); } };
// The values of the slots [from, from + length) of region.
const read = (region: Region, from: number, length: number): Slots => {
  const store = reroot(region);
  within(from + length <= store.claimed);
  return store.bytes.slice(from, from + length);
};
// Writes the length values of `values` from `from` on to the slots of store from `to` on, which its caller claimed. No
// Other version reads those slots, so the write leaves no difference.
const move = (store: Store, to: number, { values, from, length }: { readonly values: Slots; readonly from: number; readonly length: number }): void => {
  const { bytes }: OpenStore = store;
  const bulk = 32;
  if (length >= bulk && bytes instanceof Uint8Array && values instanceof Uint8Array) { bytes.set(values.subarray(from, from + length), to); }
  else { for (let index = 0; index < length; index += 1) { bytes[to + index] = values[from + index]; } }
};
// Where an operation allocates: what it is handed, and whether the slots are bytes.
interface Site { readonly bytes: boolean; readonly capabilities: Capabilities }
// A new Region of count slots whose first claimed slots are claimed.
const blank = (bytes: boolean, count: number, claimed: number): Region => ({ store: { bytes: bytes ? new Uint8Array(count) : Array.from({ length: count }), claimed }, diff: undefined });
// The same, or the abort AllocError's clause returns when there is no memory for it.
const fresh = ({ bytes, capabilities }: Site, count: number, claimed: number): Region | Aborted => {
  try { return blank(bytes, count, claimed); } catch { return capabilities()[1].out_of_memory(capabilities, count); }
};
// Slots of a Region.
interface Slice { readonly region: Region; readonly from: number; readonly length: number }
// The slots at the front of a new Region with room for `capacity`, where the first `claimed` are claimed.
const moved = (site: Site, { region: { store }, from, length }: Slice, { capacity, claimed }: { readonly capacity: number; readonly claimed: number }): Slice | Aborted => {
  const made = fresh(site, capacity, claimed);
  if (!("store" in made)) { return made; }
  move(made.store, 0, { values: store.bytes, from, length });
  return { region: made, from: 0, length: claimed };
};
// The slice with `extra` slots more, which its caller writes: in place when it ends at the claimed end and the capacity has
// Room; otherwise in a new Region with room for twice as many.
const claim = (site: Site, slice: Slice, extra: number): Slice | Aborted => {
  const { region, from, length } = slice;
  const need = length + extra;
  const growth = 2;
  const store: OpenStore = reroot(region);
  if (from + length !== store.claimed || region.store.bytes.length - from < need) { return moved(site, slice, { capacity: growth * need, claimed: need }); }
  store.claimed = from + need;
  return { region, from, length: need };
};
// Writes in place and returns a new root; region becomes the difference back to it.
const replaced = (region: Region, slot: number, value: unknown): Region => {
  const old: OpenRegion = region;
  const store: OpenStore = reroot(region);
  const made: Region = { store: region.store, diff: undefined };
  old.diff = { at: slot, old: store.bytes[slot], next: made };
  store.bytes[slot] = value;
  return made;
};

interface ArrayHandler {
  readonly empty: () => Vec;
  readonly with_room: (capabilities: Capabilities, count: Size) => Vec | Aborted;
  readonly len: (capabilities: unknown, items: Vec) => Size;
  readonly load: (capabilities: unknown, items: Vec, at: Size) => unknown;
  readonly replace: (...args: readonly [unknown, Vec, Size, unknown]) => Changed<Vec>;
  readonly push: (capabilities: Capabilities, items: Vec, value: unknown) => Changed<Vec>;
}
// Core's Array[T]. JavaScript holds no reference counts, so replace cannot tell a Region its caller holds alone; rerooting
// Gives the same values without them. A usize is a bigint where it is `wide`. An operation on numbers and one on other
// Values run in code of their own (javascript-given.ts).
const arrayRuntime = (bytes: boolean, wide: boolean): ArrayHandler => {
  const size = (value: number): Size => wide ? BigInt(value) : value;
  const empty: Vec = { $region: blank(bytes, 0, 0), $len: size(0) };
  return {
    empty: (): Vec => empty,
    with_room: (capabilities: Capabilities, count: Size): Vec | Aborted => {
      const made = fresh({ bytes, capabilities }, Number(count), 0);
      return "store" in made ? { $region: made, $len: size(0) } : made;
    },
    len: (_capabilities: unknown, items: Vec): Size => items.$len,
    load: (_capabilities: unknown, items: Vec, at: Size): unknown => {
      within(at < items.$len);
      return reroot(items.$region).bytes[Number(at)];
    },
    replace: (...[, items, at, value]: readonly [unknown, Vec, Size, unknown]): Changed<Vec> => {
      within(at < items.$len);
      return [[], { $region: replaced(items.$region, Number(at), value), $len: items.$len }];
    },
    push: (capabilities: Capabilities, items: Vec, value: unknown): Changed<Vec> => {
      const made = claim({ bytes, capabilities }, { region: items.$region, from: 0, length: Number(items.$len) }, 1);
      if (!("region" in made)) { return made; }
      const store: OpenStore = made.region.store;
      store.bytes[made.length - 1] = value;
      return [[], { $region: made.region, $len: size(made.length) }];
    },
  };
};

interface ByteHandler {
  readonly empty: () => Bytes;
  readonly with_room: (capabilities: Capabilities, count: Size) => Bytes | Aborted;
  readonly len: (capabilities: unknown, bytes: Bytes) => Size;
  readonly load: (capabilities: unknown, bytes: Bytes, at: Size) => unknown;
  readonly slice: (...args: readonly [unknown, Bytes, Size, Size]) => Bytes;
  readonly room: (capabilities: unknown, bytes: Bytes) => Size;
  readonly reclaim: (capabilities: unknown, bytes: Bytes) => Changed<Bytes>;
  readonly push: (capabilities: Capabilities, bytes: Bytes, value: number) => Changed<Bytes>;
  readonly append: (capabilities: Capabilities, bytes: Bytes, other: Bytes) => Changed<Bytes>;
}
// Core's ByteArray. Nothing replaces a byte, so every Region of bytes is a root.
const byteRuntime = (wide: boolean): ByteHandler => {
  const size = (value: number): Size => wide ? BigInt(value) : value;
  const none = size(0);
  const empty: Bytes = { $region: blank(true, 0, 0), $start: none, $len: none };
  const sliceOf = ({ $region, $start, $len }: Bytes): Slice => ({ region: $region, from: Number($start), length: Number($len) });
  const grown = ({ region, from, length }: Slice): Changed<Bytes> => [[], { $region: region, $start: size(from), $len: size(length) }];
  return {
    empty: (): Bytes => empty,
    with_room: (capabilities: Capabilities, count: Size): Bytes | Aborted => {
      const made = fresh({ bytes: true, capabilities }, Number(count), 0);
      return "store" in made ? { $region: made, $start: none, $len: none } : made;
    },
    len: (_capabilities: unknown, bytes: Bytes): Size => bytes.$len,
    load: (_capabilities: unknown, bytes: Bytes, at: Size): unknown => {
      within(at < bytes.$len);
      return bytes.$region.store.bytes[Number(bytes.$start) + Number(at)];
    },
    slice: (...[, bytes, from, to]: readonly [unknown, Bytes, Size, Size]): Bytes => {
      within(from <= to && to <= bytes.$len);
      return { $region: bytes.$region, $start: size(Number(bytes.$start) + Number(from)), $len: size(Number(to) - Number(from)) };
    },
    room: (_capabilities: unknown, bytes: Bytes): Size => {
      const { region: { store }, from, length } = sliceOf(bytes);
      return size(from + length === store.claimed ? store.bytes.length - store.claimed : 0);
    },
    // The bytes move to a new Region of the same size, since whether something else holds this one is not known here.
    reclaim: (_capabilities: unknown, bytes: Bytes): Changed<Bytes> => {
      const { region: { store }, from, length } = sliceOf(bytes);
      const kept = blank(true, store.bytes.length, length);
      move(kept.store, 0, { values: store.bytes, from, length });
      return [[], { $region: kept, $start: none, $len: bytes.$len }];
    },
    push: (capabilities: Capabilities, bytes: Bytes, value: number): Changed<Bytes> => {
      const made = claim({ bytes: true, capabilities }, sliceOf(bytes), 1);
      if (!("region" in made)) { return made; }
      const store: OpenStore = made.region.store;
      store.bytes[made.from + made.length - 1] = value;
      return grown(made);
    },
    append: (capabilities: Capabilities, bytes: Bytes, other: Bytes): Changed<Bytes> => {
      const { region: { store }, from, length } = sliceOf(other);
      const made = claim({ bytes: true, capabilities }, sliceOf(bytes), length);
      if (!("region" in made)) { return made; }
      move(made.region.store, made.from + made.length - length, { values: store.bytes, from, length });
      return grown(made);
    },
  };
};

interface TextHandler {
  readonly concat: (capabilities: unknown, left: string, right: string) => string;
  readonly encode: (capabilities: unknown, text: string) => Bytes;
  readonly decode: (capabilities: unknown, bytes: Bytes) => string;
}
// The Text of String on the JavaScript target: Strings are JavaScript strings, so concat is +, and UTF-8 goes through
// TextEncoder and TextDecoder, which drops a U+FEFF at the start unless ignoreBOM is set. The Region encode makes holds
// Exactly the bytes.
const textRuntime = (wide: boolean): TextHandler => ({
  concat: (_capabilities: unknown, left: string, right: string): string => left + right,
  encode: (_capabilities: unknown, text: string): Bytes => {
    const bytes = new TextEncoder().encode(text);
    const origin = 0n;
    const [start, length] = wide ? [origin, BigInt(bytes.length)] : [0, bytes.length];
    return { $region: { store: { bytes, claimed: bytes.length }, diff: undefined }, $start: start, $len: length };
  },
  decode: (_capabilities: unknown, { $region, $start, $len }: Bytes): string => {
    const bytes = Uint8Array.from(read($region, Number($start), Number($len)), Number);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  },
});

// A usize of the kind another has.
const sized = (like: Size, value: number): Size => typeof like === "bigint" ? BigInt(value) : value;
// The factories as source an emitted module embeds, with the functions they call, since they can reach nothing outside.
const shared = `const undo = ${undo.toString()}; const reroot = ${reroot.toString()}; const within = ${within.toString()}; const read = ${read.toString()};`;
const moving = `const move = ${move.toString()}; const blank = ${blank.toString()}; const fresh = ${fresh.toString()}; const moved = ${moved.toString()}; const claim = ${claim.toString()}; const replaced = ${replaced.toString()};`;
const arraySource = `((bytes, wide) => { ${shared} ${moving} return (${arrayRuntime.toString()})(bytes, wide); })`;
const byteSource = `((wide) => { ${shared} ${moving} return (${byteRuntime.toString()})(wide); })`;
const textSource = `((wide) => { ${shared} return (${textRuntime.toString()})(wide); })`;

export { arraySource, byteSource, read, reroot, sized, textSource };
export type { Bytes, Region, Size };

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

// Makes region the root: from the root back to region, each difference is undone and the version it left records it.
const reroot = (region: Region): Store => {
  const path: (readonly [Region, Diff])[] = [];
  for (let node = region; node.diff !== undefined; node = node.diff.next) { path.push([node, node.diff]); }
  for (const [node, { at, old, next }] of path.toReversed()) {
    Object.assign(next, { diff: { at, old: next.store.bytes[at], next: node } });
    Object.assign(node.store.bytes, { [at]: old });
    Object.assign(node, { diff: undefined });
  }
  return region.store;
};
const within = (condition: boolean): void => { if (!condition) { throw new Error("lumo: region index out of range"); } };
// The values of the slots [from, from + length) of region.
const read = (region: Region, from: number, length: number): Slots => {
  const store = reroot(region);
  within(from + length <= store.claimed);
  return store.bytes.slice(from, from + length);
};
// Writes values to the slots of region from to on, which its caller claimed. No other version reads those slots, so the
// Write leaves no difference.
const write = (region: Region, to: number, values: Slots): void => {
  const store = reroot(region);
  within(to + values.length <= store.claimed);
  if (store.bytes instanceof Uint8Array && values instanceof Uint8Array) { store.bytes.set(values, to); return; }
  for (let index = 0; index < values.length; index += 1) { Reflect.set(store.bytes, to + index, values[index]); }
};
// A new Region of count slots whose first claimed slots are claimed.
const blank = (bytes: boolean, count: number, claimed: number): Region => ({ store: { bytes: bytes ? new Uint8Array(count) : Array.from({ length: count }), claimed }, diff: undefined });
// A usize of the kind another has.
const sized = (like: Size, value: number): Size => typeof like === "bigint" ? BigInt(value) : value;
interface Helpers { readonly reroot: typeof reroot; readonly within: typeof within; readonly read: typeof read; readonly write: typeof write; readonly blank: typeof blank; readonly sized: typeof sized }

// JavaScript holds no reference counts, so replace cannot tell a Region its caller holds alone; rerooting gives the same
// Values without them.
const layoutRuntime = (bytes: boolean, { reroot: rerooted, within: inRange, read: slots, write: written, blank: made, sized: size }: Helpers): LayoutHandler => {
  // A Region moved by claim holds at least twice the slots it needs.
  const growth = 2;
  // A new Region, or the abort AllocError's clause returns when there is no memory for it.
  const fresh = (capabilities: Capabilities, count: number, claimed = 0): Region | Aborted => {
    try { return made(bytes, count, claimed); } catch { return capabilities()[1].out_of_memory(capabilities, count); }
  };
  const empty = made(bytes, 0, 0);
  return {
    empty: (): Region => empty,
    region: (capabilities: Capabilities, count: Size): Region | Aborted => fresh(capabilities, Number(count)),
    load: (_capabilities: unknown, region: Region, at: Size): unknown => {
      const [slot, store] = [Number(at), rerooted(region)];
      inRange(slot < store.claimed);
      return store.bytes[slot];
    },
    // In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the slots move to
    // The front of a new Region of twice the slots they need.
    claim: (...[capabilities, region, start, len, extra]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] | Aborted => {
      const [from, length, more, store] = [Number(start), Number(len), Number(extra), rerooted(region)];
      inRange(from + length <= store.claimed);
      if (from + length === store.claimed && store.bytes.length - store.claimed >= more) { Object.assign(store, { claimed: store.claimed + more }); return [[], region, start]; }
      const moved = fresh(capabilities, growth * (length + more), length + more);
      if (!("store" in moved)) { return moved; }
      written(moved, 0, slots(region, from, length));
      return [[], moved, size(start, 0)];
    },
    store: (...[, region, at, value]: readonly [unknown, Region, Size, unknown]): [[], Region] => { written(region, Number(at), [value]); return [[], region]; },
    // The source is read before region is rerooted, since both may be versions of one array.
    copy: (...[, region, at, from, fromAt, count]: readonly [unknown, Region, Size, Region, Size, Size, unknown]): [[], Region] => { written(region, Number(at), slots(from, Number(fromAt), Number(count))); return [[], region]; },
    // Writes in place and returns a new root; region becomes the difference back to it.
    replace: (...[, region, start, len, at, value]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] => {
      const [slot, store] = [Number(start) + Number(at), rerooted(region)];
      inRange(Number(start) + Number(len) <= store.claimed && Number(at) < Number(len));
      const changed: Region = { store, diff: undefined };
      Object.assign(region, { diff: { at: slot, old: store.bytes[slot], next: changed } });
      Reflect.set(store.bytes, slot, value);
      return [[], changed, start];
    },
    room: (...[, { store }, start, len]: readonly [unknown, Region, Size, Size, unknown]): Size => size(start, Number(start) + Number(len) === store.claimed ? store.bytes.length - store.claimed : 0),
    // The slots kept move to a new Region of the same size, since whether something else holds this one is not known here.
    reclaim: (...[, region, start, len]: readonly [unknown, Region, Size, Size, unknown]): [[], Region, Size] => {
      const [kept, length] = [made(bytes, region.store.bytes.length, Number(len)), Number(len)];
      written(kept, 0, slots(region, Number(start), length));
      return [[], kept, size(start, 0)];
    },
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
const textRuntime = (wide: boolean, { read: slots }: Readonly<Helpers>): TextHandler => ({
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
    const bytes = Uint8Array.from(slots(region, Number(start), Number(len)), Number);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  },
});

// The factories as source an emitted module embeds, with the helpers they take, since they can reach nothing outside.
const helpers = `const reroot = ${reroot.toString()}; const within = ${within.toString()}; const read = ${read.toString()}; const write = ${write.toString()}; const blank = ${blank.toString()}; const sized = ${sized.toString()};`;
const layoutSource = `((bytes) => { ${helpers} return (${layoutRuntime.toString()})(bytes, { reroot, within, read, write, blank, sized }); })`;
const textSource = `((wide) => { ${helpers} return (${textRuntime.toString()})(wide, { reroot, within, read, write, blank, sized }); })`;

export { layoutSource, read, reroot, sized, textSource };
export type { Region, Size };

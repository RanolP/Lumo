// The bytes of a Region on the JavaScript target, a Uint8Array whose length is the Region's capacity.
interface ByteView {
  readonly length: number;
  readonly [index: number]: number;
  readonly set: (array: ArrayLike<number>, offset?: number) => void;
  readonly subarray: (begin: number, end: number) => ByteView;
}
// A Region on the JavaScript target: its bytes and its claimed end, which claim moves in place.
interface Region { readonly bytes: ByteView; readonly claimed: number }
// A usize arrives as a number, or as a bigint where usize is 64 bits; a result keeps the kind of its operand.
type Size = number | bigint;
type Capabilities = () => { readonly AllocError: { readonly out_of_memory: (capabilities: unknown, size: Size) => never } };
interface MemoryHandler {
  readonly empty: () => Region;
  readonly region: (capabilities: Capabilities, capacity: Size) => Region;
  readonly load: (...args: readonly [unknown, Region, Size]) => number;
  readonly claim: (...args: readonly [Capabilities, Region, Size, Size, Size]) => [[], Region, Size];
  readonly store: (...args: readonly [unknown, Region, Size, number]) => [[], Region];
  readonly copy: (...args: readonly [unknown, Region, Size, Region, Size, Size]) => [[], Region];
}

// This factory is embedded in emitted modules, so it uses nothing outside itself. Indices out of range are
// Preconditions core's callers check, so they throw. Running out of memory performs AllocError.out_of_memory.
const memoryRuntime = (): MemoryHandler => {
  const empty: Region = { bytes: new Uint8Array(0), claimed: 0 };
  const outOfRange = "lumo: region index out of range";
  // A Region moved by claim holds at least twice the bytes it needs.
  const growth = 2;
  // The start a moved slice gets, as a bigint where usize is one.
  const front = 0n;
  const fresh = (capabilities: Capabilities, capacity: number): Region => {
    if (capacity === 0) { return empty; }
    try { return { bytes: new Uint8Array(capacity), claimed: 0 }; } catch { return capabilities().AllocError.out_of_memory(capabilities, capacity); }
  };
  const within = (condition: boolean): void => { if (!condition) { throw new Error(outOfRange); } };
  return {
    empty: (): Region => empty,
    region: (capabilities: Capabilities, capacity: Size): Region => fresh(capabilities, Number(capacity)),
    load: (_capabilities: unknown, region: Region, at: Size): number => { within(Number(at) < region.claimed); return region.bytes[Number(at)]; },
    // In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the bytes move to
    // The front of a new Region of twice the bytes they need.
    claim: (...[capabilities, region, start, len, extra]: readonly [Capabilities, Region, Size, Size, Size]): [[], Region, Size] => {
      const [from, length, more] = [Number(start), Number(len), Number(extra)];
      within(from + length <= region.claimed);
      if (from + length === region.claimed && region.bytes.length - region.claimed >= more) { Object.assign(region, { claimed: region.claimed + more }); return [[], region, start]; }
      const moved = fresh(capabilities, growth * (length + more));
      moved.bytes.set(region.bytes.subarray(from, from + length));
      Object.assign(moved, { claimed: length + more });
      return [[], moved, typeof start === "bigint" ? front : 0];
    },
    store: (...[, region, at, value]: readonly [unknown, Region, Size, number]): [[], Region] => { within(Number(at) < region.claimed); region.bytes.set([value], Number(at)); return [[], region]; },
    copy: (...[, region, at, from, fromAt, count]: readonly [unknown, Region, Size, Region, Size, Size]): [[], Region] => {
      const [to, source, length] = [Number(at), Number(fromAt), Number(count)];
      within(to + length <= region.claimed && source + length <= from.claimed);
      region.bytes.set(from.bytes.subarray(source, source + length), to);
      return [[], region];
    },
  };
};

export { memoryRuntime };

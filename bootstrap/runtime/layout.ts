// A Region of Layout[T] on the JavaScript target: a Uint8Array when T is u8, else an array with one value per slot, and
// Its claimed end, which claim moves in place. Memory's empty Region is a Uint8Array of length 0, which claim leaves.
interface Slots {
  readonly length: number;
  readonly [index: number]: unknown;
}
interface Region { readonly bytes: Slots; readonly claimed: number }
// A usize arrives as a number, or as a bigint where usize is 64 bits; a result keeps the kind of its operand.
type Size = number | bigint;
type Capabilities = () => { readonly AllocError: { readonly out_of_memory: (capabilities: unknown, size: Size) => never } };
interface LayoutHandler {
  readonly region: (capabilities: Capabilities, count: Size, of: unknown) => Region;
  readonly load: (...args: readonly [unknown, Region, Size]) => unknown;
  readonly claim: (...args: readonly [Capabilities, Region, Size, Size, Size, unknown]) => [[], Region, Size];
  readonly store: (...args: readonly [unknown, Region, Size, unknown]) => [[], Region];
  readonly replace: (...args: readonly [Capabilities, Region, Size, Size, Size, unknown]) => [[], Region, Size];
}

// This factory is embedded in emitted modules, so it uses nothing outside itself. JavaScript holds no reference counts,
// So replace cannot tell a Region its caller holds alone and always copies (lumo.typ Vec).
const layoutRuntime = (bytes: boolean): LayoutHandler => {
  const outOfRange = "lumo: region index out of range";
  // A Region moved by claim holds at least twice the slots it needs.
  const growth = 2;
  const front = 0n;
  const fresh = (capabilities: Capabilities, count: number): Region => {
    try { return { bytes: bytes ? new Uint8Array(count) : Array.from({ length: count }), claimed: 0 }; } catch { return capabilities().AllocError.out_of_memory(capabilities, count); }
  };
  const within = (condition: boolean): void => { if (!condition) { throw new Error(outOfRange); } };
  // The slots [from, from + length) of region at the front of a new Region of count slots.
  const moved = (capabilities: Capabilities, [region, from, length]: readonly [Region, number, number], count: number): Region => {
    const made = fresh(capabilities, count);
    for (let index = 0; index < length; index += 1) { Object.assign(made.bytes, { [index]: region.bytes[from + index] }); }
    return Object.assign(made, { claimed: length });
  };
  const zero = (start: Size): Size => typeof start === "bigint" ? front : 0;
  return {
    region: (capabilities: Capabilities, count: Size): Region => fresh(capabilities, Number(count)),
    load: (_capabilities: unknown, region: Region, at: Size): unknown => { within(Number(at) < region.claimed); return region.bytes[Number(at)]; },
    // In place when [start, start + len) ends at the claimed end and the capacity has room; otherwise the slots move to
    // The front of a new Region of twice the slots they need.
    claim: (...[capabilities, region, start, len, extra]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] => {
      const [from, length, more] = [Number(start), Number(len), Number(extra)];
      within(from + length <= region.claimed);
      if (from + length === region.claimed && region.bytes.length - region.claimed >= more) { Object.assign(region, { claimed: region.claimed + more }); return [[], region, start]; }
      const made = moved(capabilities, [region, from, length], growth * (length + more));
      return [[], Object.assign(made, { claimed: length + more }), zero(start)];
    },
    store: (...[, region, at, value]: readonly [unknown, Region, Size, unknown]): [[], Region] => { within(Number(at) < region.claimed); Object.assign(region.bytes, { [Number(at)]: value }); return [[], region]; },
    replace: (...[capabilities, region, start, len, at, value]: readonly [Capabilities, Region, Size, Size, Size, unknown]): [[], Region, Size] => {
      const [from, length, index] = [Number(start), Number(len), Number(at)];
      within(from + length <= region.claimed && index < length);
      const made = moved(capabilities, [region, from, length], length);
      Object.assign(made.bytes, { [index]: value });
      return [[], made, zero(start)];
    },
  };
};

export { layoutRuntime };

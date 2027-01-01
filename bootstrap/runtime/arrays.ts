// The types JavaScript gives core's caps (lumo.typ Vec), and their operations. A Vec is the JavaScript array of its elements
// And a Bytes a Uint8Array, whose buffer may have room after it. What core checks before it performs an operation, such as
// An index below the length, is not checked again.

// Counts the holders of an array, which an emitted module defines (javascript-counts.ts).
declare const $ltir_Count: { readonly last: (value: unknown) => boolean };

type Size = number | bigint;
// What an operation that takes its operand `mut` returns: the unit, and the changed operand.
type Changed<Value> = readonly [readonly [], Value];
type Aborted = readonly unknown[];
// The evidence record of an operation that allocates: Alloc, which JavaScript leaves to the garbage collector, and AllocError.
type Capabilities = () => readonly [unknown, { readonly out_of_memory: (capabilities: unknown, size: Size) => Aborted }];

// An array a write may change.
type Open = readonly unknown[] & Record<number, unknown>;
interface ArrayHandler {
  readonly empty: () => readonly unknown[];
  readonly with_room: () => readonly unknown[];
  readonly len: (capabilities: unknown, items: readonly unknown[]) => Size;
  readonly load: (capabilities: unknown, items: readonly unknown[], at: Size) => unknown;
  readonly replace: (...args: readonly [unknown, readonly unknown[], Size, unknown]) => Changed<readonly unknown[]>;
  readonly push: (capabilities: unknown, items: readonly unknown[], value: unknown) => Changed<readonly unknown[]>;
}
// Core's Array[T]. A write is in place when nothing else holds the array, and copies it first otherwise. `dup` and `drop`
// Count the elements of a T whose values have counts. A usize is a bigint when it is `wide`.
const arrayRuntime = (wide: boolean, dup?: (value: unknown) => unknown, drop?: (value: unknown) => unknown): ArrayHandler => {
  const own = (items: readonly unknown[]): Open => {
    if ($ltir_Count.last(items)) { return items; }
    const copied = [...items];
    if (dup !== undefined) { for (const item of copied) { dup(item); } }
    return copied;
  };
  // An operation called as a value owns its operands, so one that only reads the array gives it up after.
  const release = (items: readonly unknown[]): void => { if ($ltir_Count.last(items) && drop !== undefined) { for (const item of items) { drop(item); } } };
  return {
    empty: (): readonly unknown[] => [],
    with_room: (): readonly unknown[] => [],
    len: (_capabilities: unknown, items: readonly unknown[]): Size => {
      release(items);
      return wide ? BigInt(items.length) : items.length;
    },
    load: (_capabilities: unknown, items: readonly unknown[], at: Size): unknown => {
      const item = items[Number(at)];
      if (dup !== undefined) { dup(item); }
      release(items);
      return item;
    },
    replace: (...[, items, at, value]: readonly [unknown, readonly unknown[], Size, unknown]): Changed<readonly unknown[]> => {
      const index = Number(at);
      const made = own(items);
      if (drop !== undefined) { drop(made[index]); }
      made[index] = value;
      return [[], made];
    },
    push: (_capabilities: unknown, items: readonly unknown[], value: unknown): Changed<readonly unknown[]> => {
      const made = own(items);
      made[made.length] = value;
      return [[], made];
    },
  };
};

// Views of one buffer share it. The bytes after a view are written only where no view claimed them, and every buffer Lumo
// Makes keeps how many are claimed, under a symbol all modules share. A buffer without is a host's, which may write it.
type View = Uint8Array;
const claimed = Symbol.for("lumo.claimed");
type Buffered = ArrayBufferLike & { [claimed]?: number };
// Claims the bytes up to a view's end, and gives the view.
const claim = (bytes: View): View => {
  const buffer: Buffered = bytes.buffer;
  buffer[claimed] = bytes.byteOffset + bytes.length;
  return bytes;
};
// How many bytes after the view nothing claimed.
const roomAfter = (bytes: View): number => {
  const buffer: Buffered = bytes.buffer;
  const end = bytes.byteOffset + bytes.length;
  return buffer[claimed] === end ? buffer.byteLength - end : 0;
};
// The bytes of a view at the start of a new buffer of `count` bytes, with what is written after them up to `length`.
const moved = (bytes: View, count: number, length: number): View => {
  const made = new Uint8Array(new ArrayBuffer(count), 0, length);
  made.set(bytes);
  return claim(made);
};
// The view with `extra` bytes after it, which its caller writes, or the abort AllocError's clause returns.
const grown = (capabilities: Capabilities, bytes: View, { extra, wide }: { readonly extra: number; readonly wide: boolean }): View | Aborted => {
  const length = bytes.length + extra;
  if (roomAfter(bytes) >= extra) { return claim(new Uint8Array(bytes.buffer, bytes.byteOffset, length)); }
  const size = length + length;
  try { return moved(bytes, size, length); } catch { return capabilities()[1].out_of_memory(capabilities, wide ? BigInt(size) : size); }
};

interface ByteHandler {
  readonly empty: () => View;
  readonly with_room: (capabilities: Capabilities, count: Size) => View | Aborted;
  readonly len: (capabilities: unknown, bytes: View) => Size;
  readonly load: (capabilities: unknown, bytes: View, at: Size) => number;
  readonly slice: (...args: readonly [unknown, View, Size, Size]) => View;
  readonly room: (capabilities: unknown, bytes: View) => Size;
  readonly reclaim: (capabilities: unknown, bytes: View) => Changed<View>;
  readonly push: (capabilities: Capabilities, bytes: View, value: number) => Changed<View> | Aborted;
  readonly append: (capabilities: Capabilities, bytes: View, other: View) => Changed<View> | Aborted;
}
// Core's ByteArray: a slice is a view of the same buffer.
const byteRuntime = (wide: boolean): ByteHandler => {
  const size = (value: number): Size => wide ? BigInt(value) : value;
  const empty = new Uint8Array(0);
  return {
    empty: (): View => empty,
    with_room: (capabilities: Capabilities, count: Size): View | Aborted => {
      try { return moved(empty, Number(count), 0); } catch { return capabilities()[1].out_of_memory(capabilities, count); }
    },
    len: (_capabilities: unknown, bytes: View): Size => size(bytes.length),
    load: (_capabilities: unknown, bytes: View, at: Size): number => bytes[Number(at)],
    slice: (...[, bytes, from, to]: readonly [unknown, View, Size, Size]): View => bytes.subarray(Number(from), Number(to)),
    room: (_capabilities: unknown, bytes: View): Size => size(roomAfter(bytes)),
    // Whether something else holds the bytes before or after is not known here, so they move to a buffer of the same size.
    reclaim: (_capabilities: unknown, bytes: View): Changed<View> => [[], moved(bytes, bytes.buffer.byteLength, bytes.length)],
    push: (capabilities: Capabilities, bytes: View, value: number): Changed<View> | Aborted => {
      const made = grown(capabilities, bytes, { extra: 1, wide });
      if (!(made instanceof Uint8Array)) { return made; }
      made[bytes.length] = value;
      return [[], made];
    },
    append: (capabilities: Capabilities, bytes: View, other: View): Changed<View> | Aborted => {
      const made = grown(capabilities, bytes, { extra: other.length, wide });
      if (!(made instanceof Uint8Array)) { return made; }
      made.set(other, bytes.length);
      return [[], made];
    },
  };
};

interface TextHandler {
  readonly concat: (capabilities: unknown, left: string, right: string) => string;
  readonly encode: (capabilities: unknown, text: string) => View;
  readonly decode: (capabilities: unknown, bytes: View) => string;
}
// The Text of String on the JavaScript target: Strings are JavaScript strings, so concat is +, and UTF-8 goes through
// TextEncoder and TextDecoder, which drops a U+FEFF at the start unless ignoreBOM is set.
const textRuntime = (): TextHandler => {
  const [encoder, decoder] = [new TextEncoder(), new TextDecoder("utf-8", { ignoreBOM: true })];
  return {
    concat: (_capabilities: unknown, left: string, right: string): string => left + right,
    encode: (_capabilities: unknown, text: string): View => claim(encoder.encode(text)),
    decode: (_capabilities: unknown, bytes: View): string => decoder.decode(bytes),
  };
};

// The factories as source an emitted module embeds, with the functions they call, since they can reach nothing outside.
const arraySource = `((wide, dup, drop) => { return (${arrayRuntime.toString()})(wide, dup, drop); })`;
const byteSource = `((wide) => { const claimed = Symbol.for("lumo.claimed"); const claim = ${claim.toString()}; const roomAfter = ${roomAfter.toString()}; const moved = ${moved.toString()}; const grown = ${grown.toString()}; return (${byteRuntime.toString()})(wide); })`;
const textSource = `(() => { const claimed = Symbol.for("lumo.claimed"); const claim = ${claim.toString()}; return (${textRuntime.toString()})(); })`;

export { arraySource, byteSource, claim, roomAfter, textSource };

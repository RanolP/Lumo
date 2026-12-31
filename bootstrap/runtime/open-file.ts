import type { Region, Size } from "#runtime/layout.ts";
import { fstatSync, writeSync, writevSync } from "node:fs";
import { reroot, sized } from "#runtime/layout.ts";
import { isatty } from "node:tty";

// Core's Bytes: the slots [$start, $start + $len) of a Region.
interface Bytes { readonly $region: Region; readonly $start: Size; readonly $len: Size }
const chunk = 65_536;
// EIO stands for an error Node gives no code for.
const unknownError = 5;
// Standard input, output and error are descriptors 0 to 2, which a process starts with.
const lastStandardStream = 2;
// The exit code a shell gives a program that SIGPIPE ended.
const readerGone = 141;
const newline = 10;

// Node reports a failed call's code negated, as libuv does; Fs gives the platform's positive code.
const errorCode = (error: unknown): number => error instanceof Error && "errno" in error && typeof error.errno === "number" ? -error.errno : unknownError;
const errorName = (error: unknown): unknown => error instanceof Error && "code" in error ? error.code : undefined;

// Lumo performs an operation and uses its result at once, so Fs calls the OS synchronously. A descriptor that does not
// Wait says EAGAIN, and Node has no call that waits for one, so this looks again every millisecond.
const waiting = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
const pause = (): void => { Atomics.wait(waiting, 0, 0, 1); };

// A Region of bytes as the root version of its array, whose claimed end moves as bytes are added.
interface Memory { readonly bytes: Uint8Array; readonly claimed: number }
const memoryOf = (region: Region): Memory => {
  const store = reroot(region);
  if (!(store.bytes instanceof Uint8Array)) { throw new TypeError("lumo: Fs was given a Region of something else than bytes"); }
  return { bytes: store.bytes, claimed: store.claimed };
};
const claim = (region: Region, claimed: number): void => { Object.assign(region.store, { claimed }); };
const viewOf = ({ $region, $start, $len }: Bytes): Uint8Array => memoryOf($region).bytes.subarray(Number($start), Number($start) + Number($len));

const allocated = (length: number): Uint8Array | undefined => {
  try { return new Uint8Array(length); } catch (error) {
    if (error instanceof RangeError) { return undefined; }
    throw error;
  }
};
const nonempty = (parts: readonly Uint8Array[]): readonly Uint8Array[] => parts.filter((part) => part.length > 0);
// What is left of parts, one after another, without their first `count` bytes.
const after = ([first, ...rest]: readonly Uint8Array[], count: number): readonly Uint8Array[] => count < first.length ? [first.subarray(count), ...rest] : nonempty(rest.map((part) => part.subarray(count - first.length)));

// An open file. Its buffers belong to it, so every copy of its handle meets the same bytes: `length` unread bytes of
// `region` from `start`, which a slice given to the program may share, and `held` bytes of `out` the OS has not been given.
// `error` is the first failed write's code, which every later one gives again.
const FileBuffers = class {
  public region: Region = { store: { bytes: new Uint8Array(0), claimed: 0 }, diff: undefined };
  public start = 0;
  public length = 0;
  public held = 0;
  public error = 0;
  public readonly fd: number;
  public readonly terminal: boolean;
  public readonly regular: boolean;
  private readonly out = new Uint8Array(chunk);
  public constructor(fd: number) {
    this.fd = fd;
    this.terminal = isatty(fd);
    let regular = false;
    // A standard stream the program was started without fails at its first use.
    try { regular = fstatSync(fd).isFile(); } catch (error) { if (errorName(error) !== "EBADF") { throw error; } }
    this.regular = regular;
  }
  // Gives the OS what the file holds, then the bytes after them: 0, or the first error, after which nothing is tried.
  public put(bytes: Uint8Array = new Uint8Array(0)): number {
    let parts = nonempty([this.out.subarray(0, this.held), bytes]);
    this.held = 0;
    while (this.error === 0 && parts.length > 0) { parts = after(parts, this.putSome(parts)); }
    return this.error;
  }
  // Holds a piece that fits beside what the file holds, and gives a larger one to the OS with it.
  public hold(bytes: Uint8Array): number {
    if (this.error !== 0) { return this.error; }
    if (this.held + bytes.length > chunk) { return this.put(bytes); }
    this.out.set(bytes, this.held);
    this.held += bytes.length;
    return this.terminal && bytes.includes(newline) ? this.put() : 0;
  }
  // Where the next bytes read go: room in the file's Region for at least one more unread byte, or undefined when there is no
  // Memory. The Region grows with the bytes it holds, not with what a program asks to see. JavaScript cannot tell whether a
  // Slice shares it, so a full one is left behind.
  public room(): Uint8Array | undefined {
    const [end, { bytes, claimed }] = [this.start + this.length, memoryOf(this.region)];
    if (claimed === end && bytes.length > end) { return bytes.subarray(end); }
    const made = allocated(Math.max(chunk, this.length + this.length));
    if (made === undefined) { return undefined; }
    made.set(bytes.subarray(this.start, end));
    this.region = { store: { bytes: made, claimed: this.length }, diff: undefined };
    this.start = 0;
    return made.subarray(this.length);
  }
  public add(count: number): void { this.length += count; claim(this.region, this.start + this.length); }
  public seen(like: Size, length = this.length): Bytes { return { $region: this.region, $start: sized(like, this.start), $len: sized(like, length) }; }
  // Gives up to `most` unread bytes out, as a slice.
  public take(most: Size): Bytes {
    const count = Math.min(this.length, Number(most));
    const taken = this.seen(most, count);
    this.start += count;
    this.length -= count;
    return taken;
  }
  // Gives as many out as fit in `room`, written there: how many.
  public fillRoom(room: Uint8Array): number {
    const piece = viewOf(this.take(room.length));
    room.set(piece);
    return piece.length;
  }
  private putSome(parts: readonly Uint8Array[]): number {
    try { return parts.length === 1 ? writeSync(this.fd, parts[0]) : writevSync(this.fd, parts); } catch (error) {
      const name = errorName(error);
      // The reader of standard output has all it wants, as in `| head`: the program ends as SIGPIPE would end it.
      if (name === "EPIPE" && this.fd <= lastStandardStream) { process.exit(readerGone); }
      if (name === "EAGAIN") { pause(); } else { this.error = errorCode(error); }
      return 0;
    }
  }
};
type OpenFile = InstanceType<typeof FileBuffers>;

export { type Bytes, type OpenFile, FileBuffers, chunk, claim, errorCode, errorName, lastStandardStream, memoryOf, pause, viewOf };

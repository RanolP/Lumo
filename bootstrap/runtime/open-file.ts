import { claim, roomAfter } from "#runtime/arrays.ts";
import { fstatSync, writeSync, writevSync } from "node:fs";
import { isatty } from "node:tty";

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

const allocated = (length: number): Uint8Array | undefined => {
  try { return new Uint8Array(length); } catch (error) {
    if (error instanceof RangeError) { return undefined; }
    throw error;
  }
};
const nonempty = (parts: readonly Uint8Array[]): readonly Uint8Array[] => parts.filter((part) => part.length > 0);
// What is left of parts, one after another, without their first `count` bytes.
const after = ([first, ...rest]: readonly Uint8Array[], count: number): readonly Uint8Array[] => count < first.length ? [first.subarray(count), ...rest] : nonempty(rest.map((part) => part.subarray(count - first.length)));

// `bytes` with the `count` bytes just written after it.
const appended = (bytes: Uint8Array, count: number): Uint8Array => claim(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length + count));
// Where bytes can be written after `bytes`.
const following = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes.buffer, bytes.byteOffset + bytes.length, roomAfter(bytes));

// An open file. Its buffers belong to it, so every copy of its handle meets the same bytes: the `unread` bytes, which a
// Slice given to the program may share, and `held` bytes of `out` the OS has not been given.
// `error` is the first failed write's code, which every later one gives again.
const FileBuffers = class {
  public unread: Uint8Array = new Uint8Array(0);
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
  // Where the next bytes read go: room after the unread bytes for at least one more, or undefined when there is no memory.
  // The buffer grows with the bytes it holds, not with what a program asks to see. JavaScript cannot tell whether a slice
  // Shares it, so a full one is left behind.
  public room(): Uint8Array | undefined {
    if (roomAfter(this.unread) === 0) {
      const { length } = this.unread;
      const made = allocated(Math.max(chunk, length + length));
      if (made === undefined) { return undefined; }
      made.set(this.unread);
      this.unread = claim(made.subarray(0, length));
    }
    return following(this.unread);
  }
  public add(count: number): void { this.unread = appended(this.unread, count); }
  // Gives up to `most` unread bytes out, as a slice.
  public take(most: number): Uint8Array {
    const taken = this.unread.subarray(0, most);
    this.unread = this.unread.subarray(taken.length);
    return taken;
  }
  // Gives as many out as fit in `room`, written there: how many.
  public fillRoom(room: Uint8Array): number {
    const piece = this.take(room.length);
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

export { type OpenFile, FileBuffers, appended, chunk, errorCode, errorName, following, lastStandardStream, pause };

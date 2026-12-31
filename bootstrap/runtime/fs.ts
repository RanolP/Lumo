import type { Bytes, OpenFile } from "#runtime/open-file.ts";
import { FileBuffers, chunk, claim, errorCode, errorName, lastStandardStream, memoryOf, pause, viewOf } from "#runtime/open-file.ts";
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { osBytes, textOf } from "#runtime/os-string.ts";
import type { OsString } from "#runtime/os-string.ts";
import type { Size } from "#runtime/layout.ts";
import { getSystemErrorName } from "node:util";
import { sized } from "#runtime/layout.ts";

interface Ended { readonly end: Record<string, never> }
interface Full { readonly full: Record<string, never> }
interface Failed { readonly failed: { readonly "0": number } }
type Peeked = { readonly bytes: { readonly "0": Bytes } } | { readonly end: { readonly "0": Bytes } } | { readonly full: { readonly "0": Bytes } } | Failed;
type Got = { readonly more: Record<string, never> } | Ended | Full | Failed;
type Halt = Ended | Full | { readonly most: Record<string, never> } | { readonly unread: { readonly "0": number } } | { readonly unwritten: { readonly "0": number } };
interface Sent { readonly count: Size; readonly stop: Halt }
interface FsHandler {
  readonly style: () => 0 | 1;
  readonly open: (capabilities: unknown, path: OsString) => number;
  readonly create: (capabilities: unknown, path: OsString) => number;
  readonly peek: (capabilities: unknown, handle: number, least: Size) => Peeked;
  readonly read: (...args: readonly [unknown, number, Bytes, Size]) => readonly [Got, Bytes];
  readonly send: (...args: readonly [unknown, number, number, Size]) => Sent;
  readonly write: (capabilities: unknown, handle: number, bytes: Bytes) => number;
  readonly flush: (capabilities: unknown, handle: number) => number;
  readonly close: (capabilities: unknown, handle: number) => number;
  readonly standard: (capabilities: unknown, stream: number) => number;
}

// EBADF answers a handle Fs never gave or already closed.
const badHandle = 9;
const standardOutput = 1;

// Whether the system can be given path unchanged: none takes a NUL, and Node gives Windows only text.
const isSpelled = (path: readonly number[]): boolean => !path.includes(0) && (process.platform !== "win32" || textOf(path) !== undefined);

// `into` with the `count` bytes just written after it.
const appended = (into: Bytes, count: number): Bytes => {
  claim(into.$region, Number(into.$start) + Number(into.$len) + count);
  return { ...into, $len: sized(into.$len, Number(into.$len) + count) };
};

// One read into `target`: how many bytes, 0 at the end, the negated error code, or undefined when the descriptor does not
// Wait and has nothing yet. Node on Windows reports the end of a pipe as an error.
const readSome = (fd: number, target: Uint8Array): number | undefined => {
  try { return readSync(fd, target); } catch (error) {
    const name = errorName(error);
    if (name === "EAGAIN") { return undefined; }
    return name === "EOF" ? 0 : -errorCode(error);
  }
};
// The room after `into`, `most` bytes of it at most.
const roomAfter = ({ $region, $start, $len }: Bytes, most: number): Uint8Array => {
  const [{ bytes, claimed }, end] = [memoryOf($region), Number($start) + Number($len)];
  return end === claimed ? bytes.subarray(end, Math.min(bytes.length, end + most)) : bytes.subarray(end, end);
};

// Says on standard error why the program ended.
const tell = (message: string): void => {
  try { writeSync(lastStandardStream, `${message}\n`); } catch {
    // There is nowhere to say that this failed too, and the exit code still tells.
  }
};

// The open files of the process, by handle.
const FileTable = class {
  private readonly files = new Map<number, OpenFile>();
  private next = 0;
  // A new handle, 0 when no file can have the name, or the negated error code.
  public open(name: OsString, flags: "r" | "w"): number {
    const path = osBytes(name);
    if (!isSpelled(path)) { return 0; }
    try { return this.add(openSync(Buffer.from(path), flags)); } catch (error) { return -errorCode(error); }
  }
  // The handle of standard input, output or error, fd 0, 1 or 2, made the first time the program asks for it.
  public standard(stream: number): number {
    const known = [...this.files.keys()].find((handle) => this.files.get(handle)?.fd === stream);
    if (known !== undefined) { return known; }
    return stream < 0 || stream > lastStandardStream ? -badHandle : this.add(stream);
  }
  // Shows the unread bytes: at least `least`, all that are left when the file ends first, or all there is memory for.
  public peek(handle: number, least: Size): Peeked {
    const file = this.files.get(handle);
    if (file === undefined) { return { failed: { 0: badHandle } }; }
    const [stopped, seen] = [this.fill(file, Number(least)), { 0: file.seen(least) }];
    if (stopped === undefined) { return { bytes: seen }; }
    if ("failed" in stopped) { return stopped; }
    return "end" in stopped ? { end: seen } : { full: seen };
  }
  // Appends between 1 and `most` unread bytes to `into`, within its room. An empty one without room becomes a slice of the
  // File's own Region. The OS writes straight into room for a chunk.
  public read(handle: number, into: Bytes, most: Size): readonly [Got, Bytes] {
    const file = this.files.get(handle);
    if (file === undefined) { return [{ failed: { 0: badHandle } }, into]; }
    const room = roomAfter(into, Number(most));
    if (Number(most) === 0 || (room.length === 0 && Number(into.$len) > 0)) { return [{ full: {} }, into]; }
    if (file.length === 0 && room.length >= chunk) { return this.readInto(file, into, room); }
    const stopped = this.fill(file, 1);
    return stopped === undefined ? [{ more: {} }, room.length === 0 ? { ...into, ...file.take(most) } : appended(into, file.fillRoom(room))] : [stopped, into];
  }
  // Sends up to `most` bytes of one file to another, and gives how many and why it stopped. Node has no call that keeps them
  // Inside the OS, so each chunk is read and written.
  public send(to: number, from: number, most: number): readonly [number, Halt] {
    const file = this.files.get(from);
    let count = 0;
    if (file === undefined) { return [count, { unread: { 0: badHandle } }]; }
    for (;;) {
      const moved = this.sendSome(to, file, most - count);
      if (typeof moved !== "number") { return [count, moved]; }
      count += moved;
    }
  }
  // Standard error holds nothing, and goes out after everything written before it.
  public write(handle: number, bytes: Bytes): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    if (file.fd !== lastStandardStream) { return file.hold(viewOf(bytes)); }
    this.flushAll();
    return file.put(viewOf(bytes));
  }
  // Writes text of the runtime's own to standard output, in order with what the program writes there.
  public say(text: string): void { this.files.get(this.standard(standardOutput))?.hold(new TextEncoder().encode(text)); }
  public flush(handle: number): number { return this.files.get(handle)?.put() ?? badHandle; }
  public flushAll(): void {
    for (const file of this.files.values()) { if (file.held > 0) { file.put(); } }
  }
  // Flushes, then closes; gives the first error code.
  public close(handle: number): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    const flushed = file.put();
    this.files.delete(handle);
    try { closeSync(file.fd); } catch (error) { return flushed === 0 ? errorCode(error) : flushed; }
    return flushed;
  }
  // When main returns or traps: what the files hold goes out, and the next program of this process starts with none. Gives
  // Whether an output was lost.
  public end(): boolean {
    this.flushAll();
    const lost = [...this.files.values()].filter((file) => file.error !== 0);
    for (const { error } of lost) { tell(`lumo: output lost: ${getSystemErrorName(-error)}`); }
    this.files.clear();
    return lost.length > 0;
  }
  private add(fd: number): number {
    this.next += 1;
    this.files.set(this.next, new FileBuffers(fd));
    return this.next;
  }
  // Reads until the file holds `least` unread bytes, or gives why it stopped before.
  private fill(file: OpenFile, least: number): Ended | Full | Failed | undefined {
    while (file.length < least) {
      const room = file.room();
      if (room === undefined) { return { full: {} }; }
      const got = this.get(file, room);
      if (got <= 0) { return got === 0 ? { end: {} } : { failed: { 0: -got } }; }
      file.add(got);
    }
    return undefined;
  }
  private readInto(file: OpenFile, into: Bytes, target: Uint8Array): readonly [Got, Bytes] {
    const got = this.get(file, target);
    if (got <= 0) { return [got === 0 ? { end: {} } : { failed: { 0: -got } }, into]; }
    return [{ more: {} }, appended(into, got)];
  }
  // Sends up to `most` bytes a file holds, reading when it holds none: how many, or why it sent none.
  private sendSome(to: number, file: OpenFile, most: number): number | Halt {
    if (most === 0) { return { most: {} }; }
    const stopped = this.fill(file, 1);
    if (stopped !== undefined) { return "failed" in stopped ? { unread: stopped.failed } : stopped; }
    const step = Math.min(file.length, most);
    const code = this.write(to, file.seen(step, step));
    if (code === 0) { file.take(step); }
    return code === 0 ? step : { unwritten: { 0: code } };
  }
  // Reads once into `target`: how many bytes, 0 at the end, or the negated error code. Before it may have to wait for
  // Someone, what the program has written goes out, so that a question is seen before its answer is read.
  private get(file: OpenFile, target: Uint8Array): number {
    if (!file.regular) { this.flushAll(); }
    for (;;) {
      const got = readSome(file.fd, target);
      if (got !== undefined) { return got; }
      pause();
    }
  }
};

// The platform's Fs over node:fs, and what the runtime calls when main returns or traps.
const fsRuntime = (): FsHandler & { readonly say: (text: string) => void; readonly flushAll: () => void; readonly end: () => boolean } => {
  const table = new FileTable();
  return {
    // Std.fs's Style: 0 is posix, 1 windows.
    style: (): 0 | 1 => process.platform === "win32" ? 1 : 0,
    open: (_capabilities: unknown, path: OsString): number => table.open(path, "r"),
    create: (_capabilities: unknown, path: OsString): number => table.open(path, "w"),
    peek: (_capabilities: unknown, handle: number, least: Size): Peeked => table.peek(handle, least),
    read: (...[, handle, into, most]: readonly [unknown, number, Bytes, Size]): readonly [Got, Bytes] => table.read(handle, into, most),
    send: (...[, to, from, most]: readonly [unknown, number, number, Size]): Sent => {
      const [count, stop] = table.send(to, from, Number(most));
      return { count: sized(most, count), stop };
    },
    write: (_capabilities: unknown, handle: number, bytes: Bytes): number => table.write(handle, bytes),
    flush: (_capabilities: unknown, handle: number): number => table.flush(handle),
    close: (_capabilities: unknown, handle: number): number => table.close(handle),
    standard: (_capabilities: unknown, stream: number): number => table.standard(stream),
    say: (text: string): void => { table.say(text); },
    flushAll: (): void => { table.flushAll(); },
    end: (): boolean => table.end(),
  };
};

export { type FsHandler, fsRuntime, tell };

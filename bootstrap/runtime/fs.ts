import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { osBytes, textOf } from "#runtime/os-string.ts";
import type { OsString } from "#runtime/os-string.ts";

// What std.fs's Fs.read gives: a byte, the end of the file, or the platform's error code.
type Got = { readonly byte: { readonly "0": number } } | { readonly end: Record<string, never> } | { readonly failed: { readonly "0": number } };
interface FsHandler {
  readonly style: () => 0 | 1;
  readonly open: (capabilities: unknown, path: OsString) => number;
  readonly create: (capabilities: unknown, path: OsString) => number;
  readonly read: (capabilities: unknown, handle: number) => Got;
  readonly write: (capabilities: unknown, handle: number, byte: number) => number;
  readonly flush: (capabilities: unknown, handle: number) => number;
  readonly close: (capabilities: unknown, handle: number) => number;
  readonly standard: (capabilities: unknown, stream: number) => number;
}
// An open file: its descriptor, the bytes read ahead of the program, and the bytes written but not yet given to the OS.
interface OpenFile { readonly fd: number; readonly read: Buffer; start: number; end: number; readonly written: number[] }

const chunk = 65_536;
// EBADF answers a handle Fs never gave or already closed; EIO, an error Node gives no code for.
const badHandle = 9;
const unknownError = 5;
// Standard input, output and error are descriptors 0 to 2, which a process starts with.
const lastStandardStream = 2;
// Node reports a failed call's code negated, as libuv does; Fs gives the platform's positive code.
const errorCode = (error: unknown): number => error instanceof Error && "errno" in error && typeof error.errno === "number" ? -error.errno : unknownError;

// Whether the system can be given path unchanged: none takes a NUL, and Node gives Windows only text.
const isSpelled = (path: readonly number[]): boolean => !path.includes(0) && (process.platform !== "win32" || textOf(path) !== undefined);

// The open files of the process. Lumo performs an operation and uses its result at once, so Fs calls the OS
// Synchronously; the buffers both ways make a byte at a time cost no system call per byte.
const FileTable = class {
  private readonly files = new Map<number, OpenFile>();
  private next = 0;
  // A new handle, 0 when no file can have the name, or the negated error code.
  public open(name: OsString, flags: "r" | "w"): number {
    const path = osBytes(name);
    if (!isSpelled(path)) { return 0; }
    try { this.files.set(this.next + 1, { fd: openSync(Buffer.from(path), flags), read: Buffer.alloc(chunk), start: 0, end: 0, written: [] }); } catch (error) { return -errorCode(error); }
    this.next += 1;
    return this.next;
  }
  public read(handle: number): Got {
    const file = this.files.get(handle);
    if (file === undefined) { return { failed: { 0: badHandle } }; }
    const code = file.start === file.end ? this.refill(handle) : 0;
    if (code !== 0) { return { failed: { 0: code } }; }
    if (file.start === file.end) { return { end: {} }; }
    file.start += 1;
    return { byte: { 0: file.read[file.start - 1] ?? 0 } };
  }
  // Reads the next chunk ahead of the program; gives 0, or the error code.
  private refill(handle: number): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    try { file.end = readSync(file.fd, file.read, { offset: 0, length: chunk }); file.start = 0; return 0; } catch (error) { return errorCode(error); }
  }
  public write(handle: number, byte: number): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    file.written.push(byte);
    return file.written.length < chunk ? 0 : this.flush(handle);
  }
  public flush(handle: number): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    try { writeSync(file.fd, Uint8Array.from(file.written)); file.written.length = 0; return 0; } catch (error) { return errorCode(error); }
  }
  // The handle of standard input, output or error, fd 0, 1 or 2, made the first time the program asks for it.
  public standard(stream: number): number {
    const known = [...this.files.keys()].find((handle) => this.files.get(handle)?.fd === stream);
    if (known !== undefined) { return known; }
    if (stream < 0 || stream > lastStandardStream) { return -badHandle; }
    this.next += 1;
    this.files.set(this.next, { fd: stream, read: Buffer.alloc(chunk), start: 0, end: 0, written: [] });
    return this.next;
  }
  // Writes what every open file still holds, as the runtime does when main returns or traps.
  public flushAll(): void {
    for (const handle of this.files.keys()) { this.flush(handle); }
  }
  // Flushes, then closes; gives the first error code.
  public close(handle: number): number {
    const file = this.files.get(handle);
    if (file === undefined) { return badHandle; }
    const flushed = this.flush(handle);
    this.files.delete(handle);
    try { closeSync(file.fd); } catch (error) { return flushed === 0 ? errorCode(error) : flushed; }
    return flushed;
  }
};

// The platform's Fs over node:fs, and what the runtime calls when main returns or traps.
const fsRuntime = (): FsHandler & { readonly flushAll: () => void } => {
  const table = new FileTable();
  return {
    // Std.fs's Style: 0 is posix, 1 windows.
    style: (): 0 | 1 => process.platform === "win32" ? 1 : 0,
    open: (_capabilities: unknown, path: OsString): number => table.open(path, "r"),
    create: (_capabilities: unknown, path: OsString): number => table.open(path, "w"),
    read: (_capabilities: unknown, handle: number): Got => table.read(handle),
    write: (_capabilities: unknown, handle: number, byte: number): number => table.write(handle, byte),
    flush: (_capabilities: unknown, handle: number): number => table.flush(handle),
    close: (_capabilities: unknown, handle: number): number => table.close(handle),
    standard: (_capabilities: unknown, stream: number): number => table.standard(stream),
    flushAll: (): void => { table.flushAll(); },
  };
};

export { type FsHandler, fsRuntime };

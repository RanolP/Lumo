import { closeSync, openSync, readSync, writeSync } from "node:fs";

// What std.fs's Fs.read gives: a byte, the end of the file, or the platform's error code.
type Got = ["std.fs#Got.byte", number] | "std.fs#Got.end" | ["std.fs#Got.failed", number];
interface FsHandler {
  readonly open: (capabilities: unknown, path: string) => number;
  readonly create: (capabilities: unknown, path: string) => number;
  readonly read: (capabilities: unknown, handle: number) => Got;
  readonly write: (capabilities: unknown, handle: number, byte: number) => number;
  readonly flush: (capabilities: unknown, handle: number) => number;
  readonly close: (capabilities: unknown, handle: number) => number;
}
// An open file: its descriptor, the bytes read ahead of the program, and the bytes written but not yet given to the OS.
interface OpenFile { readonly fd: number; readonly read: Buffer; start: number; end: number; readonly written: number[] }

const chunk = 65_536;
// EBADF answers a handle Fs never gave or already closed; EIO, an error Node gives no code for.
const badHandle = 9;
const unknownError = 5;
// Node reports a failed call's code negated, as libuv does; Fs gives the platform's positive code.
const errorCode = (error: unknown): number => error instanceof Error && "errno" in error && typeof error.errno === "number" ? -error.errno : unknownError;

// The open files of the process. Lumo performs an operation and uses its result at once, so Fs calls the OS
// Synchronously; the buffers both ways make a byte at a time cost no system call per byte.
const FileTable = class {
  private readonly files = new Map<number, OpenFile>();
  private next = 0;
  // A new handle, or the negated error code.
  public open(path: string, flags: "r" | "w"): number {
    try { this.files.set(this.next + 1, { fd: openSync(path, flags), read: Buffer.alloc(chunk), start: 0, end: 0, written: [] }); } catch (error) { return -errorCode(error); }
    this.next += 1;
    return this.next;
  }
  public read(handle: number): Got {
    const file = this.files.get(handle);
    if (file === undefined) { return ["std.fs#Got.failed", badHandle]; }
    const code = file.start === file.end ? this.refill(handle) : 0;
    if (code !== 0) { return ["std.fs#Got.failed", code]; }
    if (file.start === file.end) { return "std.fs#Got.end"; }
    file.start += 1;
    return ["std.fs#Got.byte", file.read[file.start - 1] ?? 0];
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

// The platform's Fs over node:fs.
const fsRuntime = (): FsHandler => {
  const table = new FileTable();
  return {
    open: (_capabilities: unknown, path: string): number => table.open(path, "r"),
    create: (_capabilities: unknown, path: string): number => table.open(path, "w"),
    read: (_capabilities: unknown, handle: number): Got => table.read(handle),
    write: (_capabilities: unknown, handle: number, byte: number): number => table.write(handle, byte),
    flush: (_capabilities: unknown, handle: number): number => table.flush(handle),
    close: (_capabilities: unknown, handle: number): number => table.close(handle),
  };
};

export { type FsHandler, fsRuntime };

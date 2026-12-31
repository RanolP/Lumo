import { execFile, spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { allocations } from "./allocations.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { text } from "node:stream/consumers";

// Core.io's streams, and std.fs's Files as such streams, on both targets.
const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const cli = path.resolve(root, "src", "cli.ts");
type Target = "ts" | "c";

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C streams";
const onBoth = async (name: string, body: (target: Target) => Promise<void>): Promise<void> => {
  await test(`${name} on JavaScript`, async () => { await body("ts"); });
  await test(`${name} on C`, { skip: skipC }, async () => { await body("c"); });
};
// The exit code a shell gives a program whose reader went away.
const readerGone = 141;
const sentLines = 20_000;
const deviceLine = 100;
const deviceLines = 1000;
const longer = 20;
// The two buffers and the line.
const buffersMade = 3;
const checked = { ...process.env, LUMO_CHECK: "1" };

// A source over bytes in memory that gives at most `each` a time, as a slow pipe does, and a sink that keeps every piece.
const memory = `import core
import core.io
import std.test

struct Slow { rest: Bytes, each: usize }
impl Slow: io.Read {
  fn read(mut self: Slow, mut into: Bytes, most: usize): io.Filled =
    if self.rest.len() == 0 { io.Filled.end } else { if least(most, into.room()) == 0 { io.Filled.full } else { into.append_within(mut self.rest, least(self.each, most)); io.Filled.more } };
}
fn least(a: usize, b: usize): usize = if a < b { a } else { b }
fn slow(t: String, each: usize): Slow = Slow { rest: t.into_bytes(), each: each }

struct Kept { pieces: Vec[Bytes], room: usize }
impl Kept: io.Write {
  fn write(mut self: Kept, bytes: Bytes): Option[io.WriteError] = if self.room < bytes.len() { Option.some(io.WriteError.closed) } else {
    with AllocError = core.trap_on_oom();
    self.pieces.push(bytes); self.room = self.room - bytes.len(); Option.none
  };
  fn flush(mut self: Kept): Option[io.WriteError] = Option.none;
}
fn joined(pieces: Vec[Bytes]): String = { let all = Bytes.empty(); join(mut all, pieces, 0); text(all) }
fn join(mut all: Bytes, pieces: Vec[Bytes], at: usize) = if at < pieces.len() { all.append(pieces[at]); join(mut all, pieces, at + 1) } else { () }

fn text(b: Bytes): String = { with Raise[Utf8Error] = trap_on_raise(); String.from_utf8(b) }
fn filled(f: io.Filled, into: Bytes): String = (match f { io.Filled.more => "more ", io.Filled.end => "end ", io.Filled.full => "full ", io.Filled.failed(_) => "failed " }) + text(into)
fn seen(p: io.Peeked): String = match p { io.Peeked.bytes(b) => "bytes " + text(b), io.Peeked.end(b) => "end " + text(b), io.Peeked.full(b) => "full " + text(b), io.Peeked.failed(_) => "failed" }
fn stopped(c: io.Copied): String = c.count.to_string() + (match c.stop { io.Stop.end => " end", io.Stop.most => " most", io.Stop.full => " full", io.Stop.unread(_) => " unread", io.Stop.unwritten(_) => " unwritten" })

#[test]
fn a_read_without_a_buffer_fills_the_room_it_is_given{test.Test}() = {
  let from = slow("hello world", 4);
  let none = Bytes.empty();
  test.assert_eq(filled(from.read(mut none, 9), none), "full ");
  let five = Bytes.with_capacity(5);
  test.assert_eq(filled(from.read(mut five, 0), five), "full ");
  test.assert_eq(filled(from.read(mut five, 9), five), "more hell");
  test.assert_eq(filled(io.read_exact(mut from, mut five, 1), five), "more hello");
  test.assert_eq(filled(from.read(mut five, 9), five), "full hello");
  five.clear();
  test.assert_eq(filled(io.read_exact(mut from, mut five, 5), five), "more  worl");
  five.clear();
  test.assert_eq(filled(io.read_exact(mut from, mut five, 5), five), "end d");
}

#[test]
fn a_peek_takes_nothing_and_what_it_lent_never_changes{test.Test}() = {
  let from = io.buffered(slow("abcdefghij", 3), Bytes.with_capacity(4));
  test.assert_eq(seen(from.peek(1)), "bytes abc");
  let early = from.peek(4);
  test.assert_eq(seen(early), "bytes abcd");
  let lent = Bytes.empty();
  test.assert_eq(filled(from.read(mut lent, 2), lent), "more ab");
  test.assert_eq(match from.peek(6) { io.Peeked.bytes(b) => text(b.slice(0, 6)), _ => "?" }, "cdefgh");
  test.assert_eq(text(lent) + ", " + seen(early), "ab, bytes abcd");
  // A read that has nowhere to put a byte does not read ahead for it.
  let packed = "ab".into_bytes();
  test.assert_eq(filled(from.read(mut packed, 2), packed), "full ab");
  test.assert_eq(seen(from.peek(9)), "end cdefghij");
  test.assert_eq(filled(io.skip(mut from, 7), Bytes.empty()) + seen(from.peek(1)), "more bytes j");
  test.assert_eq(filled(io.skip(mut from, 2), Bytes.empty()) + seen(from.peek(1)), "end end ");
}

fn lines(mut from: io.Buffered[Slow], most: usize, room: usize, said: String): String = {
  let line = if room == 0 { Bytes.empty() } else { Bytes.with_capacity(room) };
  let got = io.read_until(mut from, mut line, 10, most);
  let now = said + filled(got, line) + "|";
  match got { io.Filled.more => lines(mut from, most, room, now), io.Filled.full => if line.len() == 0 { now } else { lines(mut from, most, room, now) }, _ => now }
}
#[test]
fn lines_may_be_longer_than_the_buffer_but_not_than_most{test.Test}() = {
  let lent = io.buffered(slow("one\\n\\na line longer than the buffer\\nlast", 5), Bytes.with_capacity(8));
  test.assert_eq(lines(mut lent, 100, 0, ""), "more one\\n|more \\n|more a line longer than the buffer\\n|end last|");
  let given = io.buffered(slow("one\\n\\na longer line\\nlast", 5), Bytes.with_capacity(8));
  test.assert_eq(lines(mut given, 10, 64, ""), "more one\\n|more \\n|full a longer l|more ine\\n|end last|");
}

#[test]
fn a_copy_says_why_it_stopped{test.Test}() = {
  let from = io.buffered(slow("0123456789abcdefghijklmnopqrstuvwxyz", 5), Bytes.with_capacity(8));
  let to = Kept { pieces: Vec.new(), room: 30 };
  test.assert_eq(stopped(io.copy(mut from, mut to, 0)), "0 most");
  test.assert_eq(stopped(io.copy(mut from, mut to, 12)), "12 most");
  let rest = io.copy(mut from, mut to, 1000);
  test.assert_eq(match rest.stop { io.Stop.unwritten(io.WriteError.closed) => "closed", _ => "?" }, "closed");
  test.assert_eq(joined(to.pieces), text("0123456789abcdefghijklmnopqrstuvwxyz".into_bytes().slice(0, 12 + rest.count)));
  let again = io.buffered(slow("abc", 2), Bytes.empty()); let all = Kept { pieces: Vec.new(), room: 30 };
  test.assert_eq(stopped(io.copy(mut again, mut all, 1000)) + " " + joined(all.pieces), "3 end abc");
}
`;

const written = async (name: string, source: string): Promise<{ readonly directory: string; readonly file: string }> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-io-"));
  const file = path.join(directory, `${name}.lumo`);
  await writeFile(file, source);
  return { directory, file };
};
await onBoth("core.io reads, peeks, finds lines and copies through a source of small pieces", async (target) => {
  const { file } = await written(`memory_${target}`, memory);
  const { stdout } = await executeFile(process.execPath, [cli, "test", "--target", target, file], { cwd: root, env: checked });
  assert.match(stdout, /^4 passed, 0 failed, 0 skipped$/mu);
});

// The command that runs a program, after which its arguments follow: the C binary itself, or lumo run.
interface Program { readonly directory: string; readonly command: readonly string[] }
const commandOf = async (target: Target, name: string, source: string): Promise<Program> => {
  const { directory, file } = await written(`${name}_${target}`, source);
  if (target === "ts") { return { directory, command: [process.execPath, cli, "run", file, "--"] }; }
  await executeFile(process.execPath, [cli, "run", "--target", "c", file], { cwd: root, env: checked }).catch((error: unknown) => { if (!(error instanceof Error && "code" in error && typeof error.code === "number")) { throw error; } });
  return { directory, command: [path.resolve(root, "out", `${name}_c-c`)] };
};
// What a shell script gives, whose "$@" is the program.
interface Ran { readonly stdout: string; readonly stderr: string; readonly code: number | null }
const shell = async ({ directory, command }: Program, script: string): Promise<Ran> => {
  const child = spawn("bash", ["-c", script, "bash", ...command], { cwd: directory, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  if (child.exitCode === null) { await once(child, "exit"); }
  return { stdout, stderr, code: child.exitCode };
};

// Does what its first argument says.
const tool = `import core.io
import std.cli
import std.fs
import std.os
import "std.io" as out

fn argument{cli.Args}(at: usize): os.OsString = match { with Raise[Missing] = Option.capture(); cli.Args.get(at) } { Option.some(a) => a, Option.none => From.from("") }
fn why(e: Option[io.WriteError]): String = match e { Option.none => "written", Option.some(io.WriteError.closed) => "closed", Option.some(_) => "failed" }

// Opens a file for each number below n, and writes the number to it once all are open.
fn many{fs.Fs}(n: usize) = if n == 0 { () } else {
  match fs.create("many" + n.to_string()) { fs.Opened.file(f) => { many(n - 1); let _ = f.write(n.to_string().into_bytes()); let _ = fs.close(f); }, _ => out.println("not opened") }
}
fn numbers{fs.Fs}(mut to: fs.File, n: usize): Option[io.WriteError] = if n == 0 { to.flush() } else {
  match to.write((n.to_string() + "\\n").into_bytes()) { Option.none => numbers(mut to, n - 1), stopped => stopped }
}
fn shown(p: io.Peeked): String = match p { io.Peeked.bytes(b) => "bytes " + size(b), io.Peeked.end(b) => "end " + size(b), io.Peeked.full(b) => "full " + size(b), io.Peeked.failed(_) => "failed" }
fn size(b: Bytes): String = b.len().to_string()

fn main{fs.Fs, cli.Args}() = {
  let input = out.stdin(); let output = out.stdout(); let errors = out.stderr(); let act = argument(0);
  if act == From.from("many") { many(200) } else { () };
  if act == From.from("numbers") { let _ = numbers(mut output, 100000); } else { () };
  if act == From.from("pipe") { match fs.create(argument(1)) { fs.Opened.file(f) => { let _ = numbers(mut f, 100000); out.println(why(fs.close(f))) }, _ => out.println("not opened") } } else { () };
  if act == From.from("line") { let line = Bytes.empty(); let _ = io.read_until(mut input, mut line, 10, 100); let _ = output.write(line); } else { () };
  if act == From.from("ask") { let _ = output.write("name? ".into_bytes()); let name = Bytes.empty(); let _ = io.read_until(mut input, mut name, 10, 100); let _ = output.write("hello ".into_bytes()); let _ = output.write(name); } else { () };
  if act == From.from("order") { out.println("one"); let _ = errors.write("two\\n".into_bytes()); out.println("three"); } else { () };
  if act == From.from("peek") { out.println(shown(input.peek(1000000000000))); let _ = io.copy(mut input, mut output, 3); } else { () };
  if act == From.from("extend") { match input.peek(3) { io.Peeked.bytes(b) => { let mine = b; mine.push(33); let _ = output.write(mine); }, _ => () }; let _ = io.copy(mut input, mut output, 1000); } else { () };
  if act == From.from("send") { let line = Bytes.empty(); let _ = io.read_until(mut input, mut line, 10, 100); let _ = output.write("first\\n".into_bytes()); let sent = output.send(mut input, 1000000000); let _ = errors.write(sent.count.to_string().into_bytes()); } else { () };
}
`;

const tools = new Map<Target, ReturnType<typeof commandOf>>();
const toolOn = async (target: Target): ReturnType<typeof commandOf> => {
  const made = tools.get(target) ?? commandOf(target, "tool", tool);
  tools.set(target, made);
  const program = await made;
  return program;
};
// What a script gives: its exit code after its standard output, then its standard error, without LUMO_CHECK's count.
const quiet = async (target: Target, script: string): Promise<readonly [string, string]> => {
  const { stdout, stderr, code } = await shell(await toolOn(target), script);
  const counted = "lumo: 0 live objects\n";
  assert.ok(target === "ts" || code === readerGone || `${stdout}${stderr}`.endsWith(counted), stderr);
  return [`${stdout.replace(counted, "")}${code}`, stderr.replace(counted, "")];
};
const linux = process.platform === "linux";
await onBoth("std.fs's Files work with every stream they may meet", async (target) => {
  // More files open at once than a fixed table would hold.
  assert.deepEqual(await quiet(target, '"$@" many && cat many1 many77 many200'), ["1772000", ""]);
  // A reader that goes away ends the program quietly at standard output, and is an error the program sees elsewhere.
  assert.deepEqual(await quiet(target, 'set -o pipefail; "$@" numbers | head -n 1'), ["100000\n141", ""]);
  assert.deepEqual(await quiet(target, 'mkfifo fifo; head -n 1 fifo > /dev/null & "$@" pipe fifo'), ["closed\n0", ""]);
  // Standard error goes out after everything written before it.
  assert.deepEqual(await quiet(target, '"$@" order 2>&1'), ["one\ntwo\nthree\n0", ""]);
  // A peek past the end shows what there is, however much it asks for, and takes nothing.
  assert.deepEqual(await quiet(target, 'printf abcdef | "$@" peek'), ["end 6\nabc0", ""]);
  // What a program appends to a piece it was shown does not reach the file's next bytes.
  assert.deepEqual(await quiet(target, 'printf abcdef | "$@" extend'), ["abcdef!abcdef0", ""]);
});
await onBoth("send goes on from what was read, between files and pipes", async (target) => {
  const program = await toolOn(target);
  await writeFile(path.join(program.directory, "given"), `skipped\n${"0123456789\n".repeat(sentLines)}`);
  const sent = `${sentLines * "0123456789\n".length}`;
  assert.deepEqual(await quiet(target, '(echo first; tail -n +2 given) > want; "$@" send < given > out; cmp out want'), ["0", sent]);
  assert.deepEqual(await quiet(target, '"$@" send < given | cmp - want'), ["0", sent]);
  assert.deepEqual(await quiet(target, 'cat given | "$@" send | cmp - want'), ["0", sent]);
  assert.deepEqual(await quiet(target, 'echo before > more; "$@" send < given >> more; (echo before; cat want) | cmp - more'), ["0", sent]);
});
await onBoth("a question is seen before its answer is read", async (target) => {
  const { directory, command: [command, ...rest] } = await toolOn(target);
  const child = spawn(command, [...rest, "ask"], { cwd: directory, stdio: ["pipe", "pipe", "ignore"] });
  const said: unknown[] = await once(child.stdout, "data");
  assert.equal(String(said[0]), "name? ");
  child.stdin.end("ada\n");
  const answered: unknown[] = await once(child.stdout, "data");
  assert.equal(String(answered[0]), "hello ada\n");
});
await onBoth("an output the disk has no room for is told and gives exit code 1", async (target) => {
  const { stdout, stderr, code } = await shell(await toolOn(target), '"$@" order > /dev/full');
  assert.deepEqual([stdout, code], ["", 1]);
  assert.match(stderr, /^two\nlumo: output lost: /u);
});
await test("a C program without memory for more shows what it holds and goes on, and gives unread input back", { skip: skipC === false && !linux ? "prlimit is Linux's" : skipC }, async () => {
  const [full] = await quiet("c", String.raw`prlimit --as=33554432 -- "$@" peek < /dev/zero | tr '\0' 0`);
  assert.match(full, /^full \d{7,}\n0000$/u);
  assert.deepEqual(await quiet("c", String.raw`printf 'one\ntwo\nthree\n' > lines; ("$@" line; cat) < lines`), ["one\ntwo\nthree\n0", ""]);
});

// A megabyte or two from a device through 512 bytes of the program's own, to a sink that counts.
const device = (length: number): string => `import core
import core.io
import std.fs

struct Device { left: usize }
impl Device: io.Read {
  fn read(mut self: Device, mut into: Bytes, most: usize): io.Filled = {
    let n = least(least(100, most), least(self.left, into.room()));
    if self.left == 0 { io.Filled.end } else { if n == 0 { io.Filled.full } else { bytes(mut into, self.left, n); self.left = self.left - n; io.Filled.more } }
  };
}
fn least(a: usize, b: usize): usize = if a < b { a } else { b }
fn bytes(mut into: Bytes, left: usize, n: usize) = if n == 0 { () } else { { with AllocError = core.trap_on_oom(); into.push(if left % ${deviceLine} == 1 { 10 } else { 120 }) }; bytes(mut into, left - 1, n - 1) }
struct Counted { bytes: usize }
impl Counted: io.Write {
  fn write(mut self: Counted, piece: Bytes): Option[io.WriteError] = { self.bytes = self.bytes + piece.len(); Option.none };
  fn flush(mut self: Counted): Option[io.WriteError] = Option.none;
}
fn lines[R: io.BufRead](mut from: R, mut line: Bytes, n: usize): usize = match io.read_until(mut from, mut line, 10, 200) {
  io.Filled.more => { line.clear(); lines(mut from, mut line, n + 1) },
  _ => n,
}
fn main(): i32 = {
  let from = io.buffered(Device { left: ${length} }, Bytes.with_capacity(512)); let to = Counted { bytes: 0 };
  let done = io.copy(mut from, mut to, 1000000000);
  let again = io.buffered(Device { left: ${length} }, Bytes.with_capacity(512)); let line = Bytes.with_capacity(200);
  if done.count == ${length} && to.bytes == ${length} && lines(mut again, mut line, 0) == ${length / deviceLine} { 0 } else { 1 }
}
`;
await test("a stream over a buffer the program gives allocates nothing after it, however long it is", { skip: skipC }, async () => {
  const counts = await Promise.all([1, longer].map(async (times) => {
    const { command: [binary] } = await commandOf("c", `device${times}`, device(times * deviceLine * deviceLines));
    const { stderr } = await executeFile(binary, [], { env: { ...process.env, LUMO_STATS: "1" } });
    return allocations(stderr);
  }));
  assert.equal(counts[0], counts[1]);
  assert.ok((counts[0] ?? 0) <= buffersMade, `${counts[0]} allocations`);
});

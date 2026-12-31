import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();

// Writes "!" and "hihihi" through std.fs's File: io.Write, reads it back a byte at a time through a generic io.Read, and opens a
// File that does not exist, reporting each step on standard output through std.io.
const program = (directory: string): string => `import core.io
import std.fs
import "std.io" as stdio

fn count[R: io.Read](mut r: R, mut b: Bytes, n: usize): usize = match r.read(mut b, 1) { io.Filled.more => count(mut r, mut b, n + 1), _ => n }
fn say(n: usize): String = match n == 7 { Bool.true => "read 7", Bool.false => "read other" }

fn main{fs.Fs}() = {
  match fs.create("${directory}/out.txt") {
    fs.Opened.file(f) => {
      match f.write("!".into_bytes()) { Option.none => stdio.println("wrote 1"), Option.some(_) => stdio.println("write failed") };
      match f.write("hihihi".into_bytes()) { Option.none => stdio.println("wrote 6"), Option.some(_) => stdio.println("write failed") };
      fs.close(f);
    },
    fs.Opened.failed(_) => stdio.println("create failed"),
  };
  match fs.open("${directory}/out.txt") {
    fs.Opened.file(f) => { let b = Bytes.with_capacity(7); stdio.println(say(count(mut f, mut b, 0))); fs.close(f); },
    fs.Opened.failed(_) => stdio.println("open failed"),
  };
  match fs.open("${directory}/missing.txt") {
    fs.Opened.failed(fs.OpenError.not_found) => stdio.println("not found"),
    _ => stdio.println("found"),
  }
}
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`std.fs writes, reads back and reports a missing file on ${target}`, { skip: target === "c" && !zig ? "zig is unavailable through mise" : false }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-fs-${target}-`));
    const file = path.join(directory, "fs.lumo");
    await writeFile(file, program(directory));
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
    assert.equal(stdout, "wrote 1\nwrote 6\nread 7\nnot found\n");
    assert.equal(await readFile(path.join(directory, "out.txt"), "latin1"), "!hihihi");
    if (target === "c") {assert.match(stderr, /^lumo: 0 live objects\n$/u);}
  });
}));

// Opens the file its argument names, and reports it with the first byte it holds.
const opening = `import core.io
import std.cli
import std.fs
import std.os
import "std.io" as stdio

fn first{fs.Fs}(file: fs.File): String = {
  let f = file; let b = Bytes.empty(); f.read(mut b, 1);
  match b.get(0) { Option.some(c) => c.to_string(), Option.none => "empty" }
}
fn say{fs.Fs}(o: fs.Opened): String = match o {
  fs.Opened.file(f) => first(f),
  fs.Opened.failed(fs.OpenError.not_found) => "not found",
  fs.Opened.failed(fs.OpenError.no_such_name) => "no such name",
  fs.Opened.failed(_) => "failed",
}
fn main{fs.Fs, cli.Args}() = {
  let name: Option[os.OsString] = { with Raise[Missing] = Option.capture(); cli.Args.get(0) };
  match name { Option.some(n) => stdio.println(say(fs.open(n))), Option.none => () }
}
`;
// The command that runs opening, which it writes to file; its argument follows.
const openingCommand = async (target: "ts" | "c", file: string): Promise<readonly string[]> => {
  await writeFile(file, opening);
  const cli = path.resolve(root, "src", "cli.ts");
  if (target === "ts") {return [process.execPath, cli, "run", file, "--"];}
  await executeFile(process.execPath, [cli, "run", "--target", target, file], { cwd: root });
  return [path.resolve(root, "out", "opening_c-c")];
};

await Promise.all((["ts", "c"] as const).map(async (target) => {
  const skip = target === "c" && !zig ? "zig is unavailable through mise" : false;
  await test(`std.fs opens the file of the bytes it is given, not of another name, on ${target}`, { skip }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-fs-name-${target}-`));
    const command = await openingCommand(target, path.join(directory, `opening_${target}.lumo`));
    const shell = async (script: string): Promise<string> => {
      const { stdout } = await executeFile("sh", ["-c", script, "sh", ...command], { cwd: directory });
      return stdout;
    };
    // The shell writes the byte FF, since Node gives a child process only UTF-8.
    const open = String.raw`"$@" "$(printf 'a\377.txt')"`;
    await writeFile(path.join(directory, "a\u{FFFD}.txt"), "A");
    assert.equal(await shell(open), "not found\n");
    assert.equal(await shell(String.raw`printf B > "$(printf 'a\377.txt')"; ${open}`), "66\n");
  });
  await test(`std.fs opens no file for a path with a NUL on ${target}`, { skip }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-fs-nul-${target}-`));
    const file = path.join(directory, `nul_${target}.lumo`);
    await writeFile(path.join(directory, "a"), "A");
    await writeFile(file, `import std.fs
import std.io
fn say(o: fs.Opened): String = match o { fs.Opened.file(_) => "opened", fs.Opened.failed(fs.OpenError.no_such_name) => "no such name", fs.Opened.failed(_) => "failed" }
fn main{fs.Fs}() = { io.println(say(fs.open("${directory}/a\\0b"))); io.println(say(fs.create("${directory}/a\\0b"))) }
`);
    const { stdout } = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], { cwd: root });
    assert.equal(stdout, "no such name\nno such name\n");
    assert.equal(await readFile(path.join(directory, "a"), "utf8"), "A");
  });
}));

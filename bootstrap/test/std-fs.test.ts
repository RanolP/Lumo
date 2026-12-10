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

// Writes "!" then "hi" three times through std.fs's File: io.Write, reads it back through a generic io.Read, and opens a
// File that does not exist, reporting each step on standard output through std.io.
const program = (directory: string): string => `import core.io
import std.fs
import "std.io" as stdio

fn count[R: io.Read](mut r: R, mut b: Bytes, n: usize): usize = match r.fill(mut b, 1) { io.Filled.more => count(mut r, mut b, n + 1), _ => n }
fn say(n: usize): String = match n == 7 { Bool.true => "read 7", Bool.false => "read other" }

fn main{fs.Fs}() = {
  match fs.create("${directory}/out.txt") {
    fs.Opened.file(f) => {
      let data = Bytes.empty(); data.push(104); data.push(105);
      let buf = Bytes.empty(); buf.push(33);
      match f.drain(mut buf, data, 3) { io.Drained.wrote(n) => stdio.println(say(n)), io.Drained.failed(_) => stdio.println("drain failed") };
      fs.close(f);
    },
    fs.Opened.failed(_) => stdio.println("create failed"),
  };
  match fs.open("${directory}/out.txt") {
    fs.Opened.file(f) => { let b = Bytes.empty(); stdio.println(say(count(mut f, mut b, 0))); fs.close(f); },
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
    assert.equal(stdout, "read 7\nread 7\nnot found\n");
    assert.equal(await readFile(path.join(directory, "out.txt"), "latin1"), "!hihihi");
    if (target === "c") {assert.match(stderr, /^lumo: 0 live objects\n$/u);}
  });
}));

import { execFile, spawn } from "node:child_process";
import { mkdtemp, open, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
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
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C program's streams";

// Copies standard input to standard output, and says on standard error that it ended.
const copy = `import core.io
import std.fs

fn copy{fs.Fs}(mut from: fs.File, mut to: fs.File) = { let buffer = Bytes.empty(); match from.fill(mut buffer, 1) { io.Filled.more => { let _ = to.drain(mut buffer, Bytes.empty(), 0); copy(mut from, mut to) }, _ => () } }
fn main{fs.Fs}(): i32 = {
  let from = fs.standard(fs.Stream.input); let to = fs.standard(fs.Stream.output); let errors = fs.standard(fs.Stream.error);
  copy(mut from, mut to);
  let said = "ended".into_bytes();
  let _ = errors.drain(mut said, Bytes.empty(), 0);
  7
}
`;
const endCode = 7;

// More than the 1 MiB that Node's execFile keeps of a child's output.
const lines = 70_000;
const input = "0123456789abcde\n".repeat(lines);
const runs = async (target: "ts" | "c"): Promise<void> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-streams-"));
  const [program, given, written, said] = [`copy-${target}.lumo`, "given", "written", "said"].map((name) => path.join(directory, name));
  await Promise.all([writeFile(program, copy), writeFile(given, input)]);
  const [source, output, errors] = await Promise.all([open(given), open(written, "w"), open(said, "w")]);
  const child = spawn(process.execPath, ["src/cli.ts", "run", "--target", target, program], { cwd: root, stdio: [source.fd, output.fd, errors.fd] });
  const ended = await once(child, "exit");
  await Promise.all([source.close(), output.close(), errors.close()]);
  assert.equal(await readFile(said, "utf8"), "ended");
  assert.equal(ended.at(0), endCode);
  assert.ok(await readFile(written, "utf8") === input, "what the program wrote is not what it was given");
};

await test("lumo run gives a program its standard input and all of its output on JavaScript", async () => { await runs("ts"); });
await test("lumo run gives a program its standard input and all of its output on C", { skip: skipC }, async () => { await runs("c"); });

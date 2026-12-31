import { mkdtemp, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
// The exit code of a trap, and of a C program an argument of which is not UTF-8.
const trapped = 101;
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
const skip = (target: "ts" | "c"): string | false => target === "c" && !zig ? "zig is unavailable through mise" : false;

// Runs the source with the words after its file name; under C the run must leave no object live.
const lumo = async (command: "run" | "test", target: "ts" | "c", { source, words }: { readonly source: string; readonly words: readonly string[] }): Promise<string> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-cli-${target}-`));
  const file = path.join(directory, `cli_${command}.lumo`);
  await writeFile(file, source);
  const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", command, "--target", target, file, ...words], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
  if (target === "c") { assert.match(stderr, /^lumo: 0 live objects\n$/u); }
  return stdout;
};

// Prints each argument a line, up to the one Args does not have, then how many there are through a fn that requires a
// List[String] alone.
const program = `import core.collections
import std.cli
import std.fs
import "std.io" as stdio

fn show{cli.Args, fs.Fs}(at: usize) = {
  let found: Option[String] = { with Raise[Missing] = Option.capture(); cli.Args.get(at) };
  match found { Option.some(text) => { stdio.println(text); show(at + 1) }, Option.none => () }
}
fn count{collections.List[String]}(): usize = collections.List.len()
fn main{cli.Args, fs.Fs}() = { show(0); stdio.println(count().to_string()) }
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`std.cli's Args are what the program was started with on ${target}`, { skip: skip(target) }, async () => {
    assert.equal(await lumo("run", target, { source: program, words: ["--", ".a.b", "in put.json", "--target", "한글"] }), ".a.b\nin put.json\n--target\n한글\n4\n");
    assert.equal(await lumo("run", target, { source: program, words: [] }), "0\n");
  });
  await test(`a with gives a test its own Args on ${target}`, { skip: skip(target) }, async () => {
    const source = `import std.cli
import std.test

fn at{cli.Args}(i: usize): Option[String] = { with Raise[Missing] = Option.capture(); cli.Args.get(i) }
#[test] fn given{test.Test}() = {
  let v: Vec[String] = Vec#{".a.b"};
  with cli.Args { fn len(): usize = v.len(); fn get(i: usize): String = v.get(i); };
  test.assert(match at(0) { Option.some(text) => text == ".a.b", _ => Bool.false }, "the first argument");
  test.assert(match at(1) { Option.none => Bool.true, _ => Bool.false }, "past the last argument");
}
`;
    assert.match(await lumo("test", target, { source, words: [] }), /^1 passed, 0 failed, 0 skipped$/mu);
  });
}));

await test("an argument that is not UTF-8 ends a C program before main", { skip: skip("c") }, async () => {
  await lumo("run", "c", { source: program, words: [] });
  const binary = path.resolve(root, "out", "cli_run-c");
  // The shell writes the bytes: Node gives a child process only UTF-8.
  const bad = [String.raw`a\377`, String.raw`\355\240\200`, String.raw`\300\200`];
  await Promise.all(bad.map(async (bytes) => {
    await assert.rejects(executeFile("sh", ["-c", `"$1" "$(printf '${bytes}')"`, "sh", binary]), (error: unknown) => error instanceof Error && "code" in error && error.code === trapped && "stderr" in error && String(error.stderr).startsWith("lumo: an argument is not UTF-8"));
  }));
});

await test("only run and test take a program's arguments", async () => {
  await assert.rejects(executeFile(process.execPath, ["src/cli.ts", "check", "a.lumo", "--", "x"], { cwd: root }), /usage: /u);
});

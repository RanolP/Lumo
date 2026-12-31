import { mkdtemp, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { exactWords } from "#runtime/exact-words.ts";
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
// List[os.OsString] alone.
const program = `import core.collections
import std.cli
import std.fs
import std.os
import "std.io" as stdio

fn show{cli.Args, fs.Fs}(at: usize) = {
  let found: Option[os.OsString] = { with Raise[Missing] = Option.capture(); cli.Args.get(at) };
  match found { Option.some(word) => { stdio.println(word.escape()); show(at + 1) }, Option.none => () }
}
fn count{collections.List[os.OsString]}(): usize = collections.List.len()
fn main{cli.Args, fs.Fs}() = { show(0); stdio.println(count().to_string()) }
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`std.cli's Args are what the program was started with on ${target}`, { skip: skip(target) }, async () => {
    assert.equal(await lumo("run", target, { source: program, words: ["--", ".a.b", "in put.json", "--target", "한글", "\u{FFFD}", ""] }), ".a.b\nin put.json\n--target\n한글\n\u{FFFD}\n\n6\n");
    assert.equal(await lumo("run", target, { source: program, words: [] }), "0\n");
  });
  await test(`a with gives a test its own Args on ${target}`, { skip: skip(target) }, async () => {
    const source = `import std.cli
import std.os
import std.test

fn at{cli.Args}(i: usize): Option[os.OsString] = { with Raise[Missing] = Option.capture(); cli.Args.get(i) }
#[test] fn given{test.Test}() = {
  let v: Vec[os.OsString] = Vec#{".a.b".into()};
  with cli.Args { fn len(): usize = v.len(); fn get(i: usize): os.OsString = v.get(i); };
  test.assert(match at(0) { Option.some(word) => word == ".a.b".into(), _ => Bool.false }, "the first argument");
  test.assert(match at(1) { Option.none => Bool.true, _ => Bool.false }, "past the last argument");
}
`;
    assert.match(await lumo("test", target, { source, words: [] }), /^1 passed, 0 failed, 0 skipped$/mu);
  });
}));

// A byte that starts no sequence, a surrogate, and too long a form of NUL, with the text of an OsString that has them.
const bad = [[String.raw`a\377`, String.raw`$'a\377'`], [String.raw`\355\240\200`, String.raw`$'\355\240\200'`], [String.raw`\300\200b`, String.raw`$'\300\200b'`]] as const;
// A file of that name in a new directory.
const placed = async (name: string, text: string): Promise<string> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-cli-bytes-"));
  const file = path.join(directory, name);
  await writeFile(file, text);
  return file;
};
// Runs the command with the word printf writes, since Node gives a child process only UTF-8.
const withBytes = async (bytes: string, command: readonly string[]): Promise<string> => {
  const { stdout } = await executeFile("sh", ["-c", `exec "$@" "$(printf '${bytes}')"`, "sh", ...command], { cwd: root });
  return stdout;
};

await test("Args keeps the bytes of an argument that is not UTF-8 on ts", async () => {
  const file = await placed("cli_bytes.lumo", program);
  await Promise.all(bad.map(async ([bytes, shown]) => {
    assert.equal(await withBytes(bytes, [process.execPath, "src/cli.ts", "run", file, "--", "\u{FFFD}"]), `\u{FFFD}\n${shown}\n2\n`);
  }));
});

await test("Args keeps the bytes of an argument that is not UTF-8 on c", { skip: skip("c") }, async () => {
  const file = await placed("cli_bytes_c.lumo", program);
  await executeFile(process.execPath, ["src/cli.ts", "run", "--target", "c", file], { cwd: root });
  await Promise.all(bad.map(async ([bytes, shown]) => {
    assert.equal(await withBytes(bytes, [path.resolve(root, "out", "cli_bytes_c-c"), "\u{FFFD}"]), `\u{FFFD}\n${shown}\n2\n`);
  }));
  assert.equal(await withBytes(String.raw`a\377`, [process.execPath, "src/cli.ts", "run", "--target", "c", file, "--", "\u{FFFD}"]), `\u{FFFD}\n$'a\\377'\n2\n`);
});

// Setting process.title writes over what /proc/self/cmdline reads.
await test("exactWords reads Node's diagnostic report where /proc does not have the arguments", async () => {
  const file = await placed("report.ts", `import { exactWords } from ${JSON.stringify(path.resolve(root, "runtime", "exact-words.ts"))};
process.title = "x".repeat(200);
process.stdout.write(JSON.stringify(exactWords(process.argv.slice(2))));
`);
  assert.equal(await withBytes(String.raw`a\377`, [process.execPath, file, "\u{FFFD}"]), "[[239,191,189],[97,255]]");
});

// Every byte an argument can hold, and what a shell would read: quotes, an expansion, printf's own signs, newlines at the end.
await test("exactCommand starts a program with the bytes this process was given", async () => {
  const file = await placed("pass.ts", `import { exactCommand } from ${JSON.stringify(path.resolve(root, "runtime", "exact-words.ts"))};
import { spawn } from "node:child_process";
spawn(...exactCommand(["printf", "%s\\\\n--\\\\n"], process.argv.slice(2)), { stdio: "inherit" });
`);
  const lastByte = 255;
  const octal = 8;
  const octalDigits = 3;
  const every = Array.from({ length: lastByte }, (_hole, index) => `\\${(index + 1).toString(octal).padStart(octalDigits, "0")}`).join("");
  const script = `exec "$@" "$(printf '${every}')" "$(printf 'a\\377')\n\n"`;
  const given = [`'"$HOME $(x) \`x\` %s \\ * ~`, "", "\n\n", "\u{FFFD}"];
  const [passed, straight] = await Promise.all([[process.execPath, file], ["printf", String.raw`%s\n--\n`]].map(async (command: readonly string[]) => {
    const { stdout } = await executeFile("sh", ["-c", script, "sh", ...command, ...given], { cwd: root, encoding: "buffer" });
    return stdout.toString("hex");
  }));
  assert.equal(passed, straight);
  assert.match(straight, /fdfeff0a2d2d0a61ff0a0a0a2d2d0a$/u);
});

await test("exactWords stops where no place has the arguments", () => {
  assert.throws(() => exactWords(["not an argument of this process \u{FFFD}"]), /^Error: lumo: cannot tell the bytes of an argument that has U\+FFFD$/u);
});

await test("only run and test take a program's arguments", async () => {
  await assert.rejects(executeFile(process.execPath, ["src/cli.ts", "check", "a.lumo", "--", "x"], { cwd: root }), /usage: /u);
});

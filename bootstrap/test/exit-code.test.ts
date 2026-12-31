import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const output = path.resolve(root, "out");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
// POSIX keeps an exit code's low 8 bits, so -1 is 255.
const minusOne = 255;
const targets = await zigAvailable() ? ["ts", "c"] as const : ["ts"] as const;

interface Exited { readonly code: number; readonly stdout: string; readonly stderr: string }

// The code `run`, or `test` when command says so, exits with and what it wrote.
const exited = async (target: string, [name, source]: readonly [string, string], command = "run"): Promise<Exited> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `exit-${name}.lumo`);
  await writeFile(file, source);
  try {
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", command, "--target", target, file], { cwd: root });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "number" || !("stdout" in error) || typeof error.stdout !== "string" || !("stderr" in error) || typeof error.stderr !== "string") {throw error;}
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};

await test(`main's i32 is the exit code, a trap exits with 101, and another result fails the build on ${targets.join(" and ")}`, async () => {
  await Promise.all(targets.map(async (target) => {
    const { code } = await exited(target, [`minus-${target}`, "fn main(): i32 = 0 - 1\n"]);
    assert.equal(code, minusOne, target);
    const trapped = await exited(target, [`trap-${target}`, "fn main(): i32 = { let a: i32 = 2147483647; a + 1 }\n"]);
    assert.deepEqual(trapped, { code: 101, stdout: "", stderr: "lumo: integer overflow\n" }, target);
    const string = await exited(target, [`string-${target}`, "fn main(): String = \"x\"\n"]);
    assert.match(string.stderr, /main returns String, but its result is the exit code: \(\) or i32/u, target);
  }));
});

// A cap that a function value binds is a parameter of the main that makes it, and the platform gives it as it gives the rest.
const binding = `struct Person { name: String, age: i32 }
fn applied(f: box fn (Vec[Person]) -> i32, v: Vec[Person], n: i32): i32 = if n == 0 { f(v) } else { applied(f, v, n - 1) }
fn main(): i32 = applied(fn (v: Vec[Person]): i32 = v[0].age + 1, Vec#{Person { name: "ann", age: 7 }}, 3)
`;

await test(`main gives a function value the caps it binds on ${targets.join(" and ")}`, async () => {
  await Promise.all(targets.map(async (target) => {
    assert.deepEqual(await exited(target, [`binding-${target}`, binding]), { code: 8, stdout: "", stderr: "" }, target);
  }));
});

// Each kind of result a test can end with: a pass, a failure that compares values, a skip, and a soft failure after a note
// And a line the test printed itself.
const tests = `import std.test
import std.fs
import std.io
#[test]
fn adds{test.Test}() = test.assert_eq(1 + 1, 2)
#[test]
fn differs{test.Test}() = { test.Test.note("why", "on purpose"); test.assert_eq("a", "b"); test.assert(Bool.false, "unreached") }
#[test]
fn skips{test.Test}() = test.Test.skip("not today")
#[test]
fn prints{test.Test, fs.Fs}() = { io.println("from the test"); test.Test.check(test.Failure { message: "soft", compared: Option.none }); test.assert(Bool.true, "x") }
`;
const report = `test adds
  ok
test differs
  why: on purpose
  failed: values differ
    expected: b
    actual: a
  FAILED
test skips
  skipped: not today
  skipped
test prints
from the test
  failed: soft
  FAILED
1 passed, 2 failed, 1 skipped
`;
const crashing = "import std.test\n#[test]\nfn fine{test.Test}() = test.assert(Bool.true, \"x\")\n#[test]\nfn boom{test.Test}() = { let a: i32 = 2147483647; test.assert(a + 1 == 0, \"x\") }\n#[test]\nfn never{test.Test}() = ()\n";

await test(`lumo test reports each #[test] fn through TestReporter, exits 1 when one failed, and reports a trap as a crash on ${targets.join(" and ")}`, async () => {
  await Promise.all(targets.map(async (target) => {
    assert.deepEqual(await exited(target, [`tests-${target}`, tests], "test"), { code: 1, stdout: report, stderr: "" }, target);
    const passing = await exited(target, [`passing-${target}`, "import std.test\n#[test]\nfn adds{test.Test}() = test.assert_eq(2, 1 + 1)\n"], "test");
    assert.deepEqual(passing, { code: 0, stdout: "test adds\n  ok\n1 passed, 0 failed, 0 skipped\n", stderr: "" }, target);
    const crashed = await exited(target, [`crash-${target}`, crashing], "test");
    assert.deepEqual(crashed, { code: 101, stdout: "test fine\n  ok\ntest boom\n  crashed\n", stderr: "lumo: integer overflow\n" }, target);
    const { stderr } = await exited(target, [`reporter-run-${target}`, "import std.test\nfn main{test.TestReporter}() = test.begin(\"x\")\n"]);
    assert.match(stderr, /a main that requires std\.test's TestReporter runs only under lumo test/u, target);
  }));
});

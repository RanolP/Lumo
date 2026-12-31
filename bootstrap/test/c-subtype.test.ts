import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

// A value of a subtype where its supertype has a type parameter in it, so C holds it as bytes a witness sizes.
const root = path.resolve(import.meta.dirname, "..");

const executeFile = promisify(execFile);
const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skip = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C subtype tests";

const same = async (file: string, expected: string): Promise<void> => {
  const [typescript, compiled] = [await reported("ts", file, {}), await reported("c", file, { LUMO_CHECK: "1" })];
  assert.equal(typescript.stdout, expected);
  assert.equal(compiled.stdout, expected);
  assert.equal(compiled.stderr, "lumo: 0 live objects\n");
};

const capturing = `struct Bad { code: i32 }

fn check[T]{Raise[Bad]}(good: Bool, x: T): T = if good { x } else { Raise.raise(Bad { code: 3 }) }

fn as_result[T](good: Bool, x: T): Result[T, Bad] = { with Raise[Bad] = Result.capture(); let v: T = check(good, x); Result.ok(v) }
fn as_option[T](good: Bool, x: T): Option[T] = { with Raise[Bad] = Option.capture(); let v: T = check(good, x); Option.some(v) }

fn of_result[T](r: Result[T, Bad]): i32 = match r { Result.ok(_) => 1, Result.err(e) => e.code }
fn of_option[T](o: Option[T]): i32 = match o { Option.some(_) => 2, Option.none => 4 }

fn main(): (i32, i32, i32, i32, i32, i32) = (
  of_result(as_result(Bool.true, "x")), of_result(as_result(Bool.false, "x")), of_result(as_result(Bool.false, 7i64)),
  of_option(as_option(Bool.true, "x")), of_option(as_option(Bool.false, "x")), of_option(as_option(Bool.false, 7i64)),
)
`;
// Regression: the clause of a with in a generic fn takes its abort's value as bytes, and the adapter around it did not know
// The bytes were the whole Result: it built a Result's last case from them, or gave up on an Option.
await test("a with in a generic fn captures a raise on both targets", { skip }, async () => {
  const output = path.resolve(root, "out");
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, "capture-in-generic.lumo");
  await writeFile(file, capturing);
  await same(file, "1\n3\n3\n2\n4\n4\n");
});

// Regression: a sum into one with more cases was read and written as a C union, which bytes are not.
await test("cases, sums and records go into wider generic types on both targets", { skip }, async () => {
  await same(path.resolve(root, "test", "fixtures", "subtype-into-generic.ltir"), "a\n22\n33\n44\na\n22\n33\n44\n");
});

// Regression: a case of known types was handed over in place, and its reader copied the size of the whole sum, past its end.
// Used asks for a larger type at every call, so past some depth its copies take the type when the program runs.
await test("a case of known types is copied into its generic sum before the sum's bytes are read", () => {
  const program = toLtir("type E[T] = (`big`, T) | (`small`, i32)\nfn make[T] (big: T): return E[T] := let _ = drop big in return (`small`, `7`)\nfn used[T] (big: T): return () := let made = make[T](big) in used[E[T]](made)\nfn main(): return () := used[String](`a`)", "ltir");
  const emitted = emitC(program);
  const [, returned = ""] = /memcpy\(output, (?<value>\S+), \(lumo_witness_\d+\)->size\)/u.exec(emitted) ?? [];
  assert.match(emitted, new RegExp(String.raw`unsigned char ${returned}\[\(lumo_witness_\d+\)->size\];`, "u"));
});

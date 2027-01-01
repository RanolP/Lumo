import { executeFile, reported } from "./reported.ts";
import { mkdir, writeFile } from "node:fs/promises";
import { allocations } from "./allocations.ts";
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

// A mut argument that is a field is moved out of the value around it for the call (lumo.typ, mut, let 매개변수).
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
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C field place tests";

const run = async (target: "ts" | "c", name: string, source: string): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `field-places-${name}.lumo`);
  await writeFile(file, source);
  return reported(target, file, target === "c" ? { LUMO_CHECK: "1", LUMO_STATS: "1" } : {});
};

// Each turn passes a field as mut beside a read of its own struct, two fields of a struct in a tuple, and adds to a field.
const passing = (turns: number): string => `struct Pair { left: Vec[i64], right: Vec[i64] }
struct Table { rows: Vec[i64], inner: (Pair, i64), add: i64 }
fn put(mut left: Vec[i64], mut right: Vec[i64], at: usize) = { left.set(at, 1); right.set(at, 2); }
fn fill(mut table: Table, turns: usize) = if turns == 0 { () } else {
  table.rows.set(1, table.rows[1] + table.add);
  put(mut table.inner.0.left, mut table.inner.0.right, 1);
  table.inner.1 = table.inner.1 + 1;
  fill(mut table, turns - 1)
}
fn main(): (i64, i64, i64, i64) = {
  let mut table = Table { rows: Vec#{0; 4}, inner: (Pair { left: Vec#{0; 4}, right: Vec#{0; 4} }, 0), add: 3 };
  fill(mut table, ${turns});
  (table.rows[1], table.inner.0.left[1], table.inner.0.right[1], table.inner.1)
}
`;

const turns = { few: 10, many: 30 };
await test("passing a field of a struct or a tuple as mut does not copy it", { skip: skipC }, async () => {
  const [few, many] = [await run("c", "few", passing(turns.few)), await run("c", "many", passing(turns.many))];
  assert.equal(few.stdout, "30\n1\n2\n10\n");
  assert.equal(many.stdout, "90\n1\n2\n30\n");
  assert.equal(allocations(many.stderr) - allocations(few.stderr), 0);
});

// Kept is a copy of the field, so what the calls change is not seen in it. A later argument that changes the struct
// Runs after the field before it was read, so what it pushed is lost, and an abort leaves the field as it was.
const values = `struct Bad
struct S { v: Vec[i32], n: i32 }
fn add(mut v: Vec[i32], n: i32) = v.push(n)
fn size(n: usize): i32 = if n == 0 { 0 } else { 1 + size(n - 1) }
fn next(mut n: i32): i32 = { n = n + 1; n }
fn both(mut s: S): i32 = { s.v.push(100); 1 }
fn refuse{Raise[Bad]}(mut v: Vec[i32]): i32 = { v.push(9); Raise.raise(Bad) }
fn exchange(mut a: i32, mut b: i32) = { let t = a; a = b; b = t; }
fn main(): (i32, i32, i32, i32, i32) = {
  let mut s = S { v: Vec#{1i32}, n: 1 };
  let kept = s.v;
  add(mut s.v, next(mut s.n));
  add(mut s.v, both(mut s));
  let _ = { with Raise[Bad] = Option.capture(); refuse(mut s.v) };
  let mut pair = (S { v: Vec#{}, n: 5 }, 7);
  exchange(mut pair.1, mut pair.0.n);
  (s.v[1], s.v[2], size(s.v.len()), size(kept.len()), pair.0.n * 10 + pair.1)
}
`;
const keeps = async (target: "ts" | "c"): Promise<void> => {
  const { stdout } = await run(target, `values-${target}`, values);
  assert.equal(stdout, "2\n1\n3\n1\n75\n");
};
await test("a field passed as mut takes its new value and other copies keep theirs, on JS", async () => { await keeps("ts"); });
await test("a field passed as mut takes its new value and other copies keep theirs, on C", { skip: skipC }, async () => { await keeps("c"); });

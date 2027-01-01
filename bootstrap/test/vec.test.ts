import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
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
const targets = await zigAvailable() ? ["ts", "c"] : ["ts"];
const run = async (target: string, file: string): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const result = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
  return result;
};

await test(`examples/vec.lumo reads, shares, repeats and nests Vecs built by element literals on ${targets.join(" and ")}`, async () => {
  const file = path.resolve(root, "examples", "vec.lumo");
  const expected = ["v 10 11 12 13 14 15 16", "v 1 2 3 /v 1 9 3 4", "v 7 7 7", "0", "3 missing", "3", "5 -1"].map((line) => `${line}\n`).join("");
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await run(target, file);
    assert.equal(stdout, expected, target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
});

await test(`v[i] at len traps on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-trap.lumo");
  await writeFile(file, "import core\nfn main(): i64 = { let v = Vec[i64]#{1, 2}; v[2] }\n");
  await Promise.all(targets.map(async (target) => {
    await assert.rejects(run(target, file), (error: unknown) => error instanceof Error && error.message.includes("lumo: trap"), target);
  }));
});

// A mut self holds its Vec alone, so set writes in place: 200000 reads and writes stay linear. On C, before set took self
// Apart first, every set copied the Region; on JS, before Regions were rerooted, every set copied. Either takes minutes.
await test(`set on a Vec nothing else holds writes in place on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-set.lumo");
  await writeFile(file, `import core
fn fill(mut v: Vec[i64], n: i64) = match n == 0 { Bool.true => (), Bool.false => { v.push(n); fill(mut v, n - 1) } }
fn bump(mut v: Vec[i64], at: usize) = match at == v.len() { Bool.true => (), Bool.false => { v.set(at, v[at] + 1); bump(mut v, at + 1) } }
fn total(v: Vec[i64], at: usize, acc: i64): i64 = match at == v.len() { Bool.true => acc, Bool.false => total(v, at + 1, acc + v[at]) }
fn main(): i64 = { let mut v: Vec[i64] = Vec.new(); fill(mut v, 200000); bump(mut v, 0); total(v, 0, 0) }
`);
  await Promise.all(targets.map(async (target) => {
    const { stdout } = await reported(target, file);
    assert.equal(stdout, "20000300000\n", target);
  }));
});

await test(`examples/tree-map.lumo orders keys, replaces and removes them, and keeps copies apart on ${targets.join(" and ")}`, async () => {
  const file = path.resolve(root, "examples", "tree-map.lumo");
  const keys = Array.from({ length: 22 }, (_key, index) => index + 1).join(" ");
  const expected = [`22 ${keys}`, "20 22 none 1 0 2", "missing", "e 1=10 2=20 3=30", "3 apple pear 한 has pear"].map((line) => `${line}\n`).join("");
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await run(target, file);
    assert.equal(stdout, expected, target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
});

// Regression: Vec[T] holds T only through Holds[T], whose expansion once dropped T, so capability keys dropped it, and a function
// Whose effects need Layout[Vec[usize]] and Layout[Vec[(u32, u32)]] failed with a duplicate capability. Their tags now carry T.
await test(`a function needing Layout[Vec[A]] and Layout[Vec[B]] compiles on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-phantom-layouts.lumo");
  await writeFile(file, `import core
fn both(n: usize, low: u32): usize = {
  let mut counts = Vec.new();
  counts.push(Vec[usize]#{n, n});
  let mut pairs = Vec.new();
  pairs.push(Vec[(u32, u32)]#{(low, low)});
  counts.len() + counts[0].len() + pairs[0].len()
}
fn main(): usize = both(7, 1)
`);
  await Promise.all(targets.map(async (target) => {
    const { stdout } = await reported(target, file);
    assert.equal(stdout, "4\n", target);
  }));
});

// Arms that build `none` and `some` join to Option at its argument, so Vecs of Option[u32] and Option[usize] need two Layouts.
await test(`match arms of none and some fill Vecs of Option[u32] and Option[usize] on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-option-join.lumo");
  await writeFile(file, `import core
fn small(on: Bool, v: u32): Option[u32] = match on { Bool.true => Option.none, Bool.false => Option.some(v) }
fn wide(on: Bool, v: usize): Option[usize] = match on { Bool.true => Option.some(v), Bool.false => Option.none }
fn count(o: Option[u32]): usize = match o { Option.some(_) => 1, Option.none => 0 }
fn main(): usize = {
  let mut smalls = Vec.new();
  smalls.push(small(Bool.true, 1));
  smalls.push(small(Bool.false, 2));
  let mut wides = Vec.new();
  wides.push(wide(Bool.true, 3));
  let held = match wides[0] { Option.some(n) => n, Option.none => 0 };
  smalls.len() + wides.len() + count(smalls[1]) + held
}
`);
  await Promise.all(targets.map(async (target) => {
    const { stdout } = await reported(target, file);
    assert.equal(stdout, "7\n", target);
  }));
});

// Regression: a user's enum T and struct E took the names of core's type parameters, so instantiating compare_bytes bound
// T twice and Result[T, E] lost its E.
await test(`a user's T and E stay apart from core's type parameters on ${targets.join(" and ")}`, async () => {
  const file = path.resolve(root, "test", "fixtures", "shadowing-type-names.lumo");
  await Promise.all(targets.map(async (target) => {
    const { stdout } = await run(target, file);
    assert.equal(stdout, "same\n7\n", target);
  }));
});

await test(`Vecs are equal when their elements are, in order, on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-equal.lumo");
  await writeFile(file, `import core
fn say(b: Bool): String = match b { Bool.true => "ok", Bool.false => "failed" }
fn main(): (String, String, String) = {
  let v = Vec[String]#{"a", "b"};
  let mut longer = v; longer.push("c");
  let none: Vec[String] = Vec.new();
  (say(v == Vec#{"a", "b"} && none == Vec.new()), say(v != longer && longer != v && v != none), say(v != Vec#{"b", "a"} && Vec#{v, none} == Vec#{v, none}))
}
`);
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await run(target, file);
    assert.equal(stdout, "ok\nok\nok\n", target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
});

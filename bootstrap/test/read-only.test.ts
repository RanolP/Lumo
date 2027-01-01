import { executeFile, reported } from "./reported.ts";
import { allocated } from "./allocations.ts";
import assert from "node:assert/strict";
import { entryName } from "#src/link.ts";
import { print } from "#src/lipir/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { toLinked } from "#src/lipir/lipir.ts";
import { toLtir } from "./linking.ts";

// Values that are only read (lipir.typ 읽기만 하는 값) are not counted on a target that counts references. A program computes
// The same and releases every cell, and writes in place where it did.
const fixture = (name: string): string => `${import.meta.dirname}/fixtures/linking/${name}.lumo`;
const core = await readCoreModules();

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", `${import.meta.dirname}/../..`, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C tests of read-only values";

// The linked code of one function of a program, on a target that counts.
const codeOf = (source: string, name: string): string => {
  const text = print(toLinked(toLtir(source, "lumo", { moduleName: "demo", core }), { exported: [entryName("demo")], platform: () => true, counts: "references" }));
  return new RegExp(`^fn !?_L4demo\\d+${name}(?:@\\d+)?\\(.*?^\\}`, "msu").exec(text)?.[0] ?? assert.fail(`no function ${name}`);
};
const counts = (code: string): readonly string[] => (code.match(/^ *(?:dup|drop)(?= )/gmu) ?? []).map((count) => count.trim());

const expected = "10\n-2\n10\n23\n5\n2\n8\n18\n10\n20\n20\n10\n600\n18\n19\n";

await test("a program that reads, keeps, takes apart and gives up values computes the same on ts", async () => {
  const { stdout } = await reported("ts", fixture("read-only"));
  assert.equal(stdout, expected);
});

await test("a program that reads, keeps, takes apart and gives up values computes the same on c, and releases every cell", { skip: skipC }, async () => {
  const { stdout, stderr } = await reported("c", fixture("read-only"), { LUMO_CHECK: "1" });
  assert.equal(stdout, expected);
  assert.match(stderr, /^lumo: 0 live objects\n$/u);
});

const reading = `fn total(v: Vec[i64], at: usize, sum: i64): i64 = if at < v.len() { total(v, at + 1, sum + v[at]) } else { sum }
fn even(v: Vec[i64], at: usize): i64 = if at < v.len() { v[at] + odd(v, at + 1) } else { 0 }
fn odd(v: Vec[i64], at: usize): i64 = if at < v.len() { even(v, at + 1) - v[at] } else { 0 }
fn both(v: Vec[i64]): i64 = total(v, 0, 0) + even(v, 0)
fn main(): i64 = { let v = Vec#{1, 2, 3}; both(v) + both(v) }
`;

await test("functions that only read a value count nothing, also when they call each other, and its owner gives it up once", () => {
  for (const name of ["total", "even", "odd", "both"]) {assert.deepEqual(counts(codeOf(reading, name)), [], name);}
  assert.deepEqual(counts(codeOf(reading, String.raw`main@\d+`)).filter((count) => count === "dup"), []);
});

const keeping = (body: string): string => codeOf(`struct Pair { left: Vec[i64], right: Vec[i64] }
fn part(p: Pair, n: i32): Vec[i64] = ${body}
fn main(): (usize, usize) = { let p = Pair { left: Vec#{1}, right: Vec#{2} }; (part(p, 3).len(), part(p, 4).len()) }
`, "part");

await test("a function that keeps a value or a part of it owns what it keeps", () => {
  const kept = keeping("if n == 0 { p.left } else { part(p, n - 1) }");
  assert.ok(counts(kept).includes("drop"), kept);
  assert.doesNotMatch(kept, /return read/u);
});

await test("a tail call that may come back stays one, and one that cannot gives its value up after it", async () => {
  const calling = await readFile(fixture("read-only-calls"), "utf8");
  for (const name of ["ping", "pong"]) {assert.match(codeOf(calling, name), /tail call/u, name);}
  const last = codeOf(calling, "last");
  assert.doesNotMatch(last, /tail call/u);
  assert.equal(counts(last).filter((count) => count === "drop").length, 1);
});

await test("functions that read a value and tail-call each other run in constant stack on c", { skip: skipC }, async () => {
  const { stdout } = await reported("c", fixture("read-only-calls"));
  assert.equal(stdout, "4500000\n");
});

await test("a value that was only read is still written in place on c", { skip: skipC }, async () => {
  const file = fixture("read-only-writes");
  const few = await allocated(file, "few", { printed: "2\n10\n" });
  const many = await allocated(file, "many", { printed: "2\n40\n", replacements: [["play(mut board, 10)", "play(mut board, 40)"]] });
  assert.equal(many - few, 0);
});

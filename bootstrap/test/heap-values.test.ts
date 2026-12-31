import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";

// A value on the heap is freed however it is used: one no name is given.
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
const targets = await zigAvailable() ? ["ts", "c"] as const : ["ts"] as const;
const on = targets.join(" and ");

// Runs the program on each target, C with LUMO_CHECK, and expects main's result and that C leaks nothing.
const prints = async (name: string, source: string, expected: string): Promise<void> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `heap-${name}.lumo`);
  await writeFile(file, source);
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
    assert.equal(stdout, expected, target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
};

const list = `enum List { .nil, .cons(i32, List) }
fn sum(l: List): i32 = match l { List.nil => 0, List.cons(x, rest) => x + sum(rest) }
fn made(): List = List.cons(1, List.cons(2, List.nil))
fn bytes(): Bytes = { let b = Bytes.empty(); b.push(65); b }
`;

await test(`a statement's value is dropped on ${on}`, async () => {
  await prints("statement", `${list}fn twice(n: i32): i32 = if n == 0 { 0 } else { made(); bytes(); Option.some(bytes()); twice(n - 1) }
fn main(): (String, String) = ({ made(); bytes(); "a" + "b"; 3i32 }.to_string(), twice(3).to_string())
`, "3\n0\n");
});

import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";

// Each program recurses a million deep, far past either target's stack, so it prints ok only when the recursion loops.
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
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C tail call tests";

const prelude = `fn say(b: Bool): String = match b { Bool.true => "ok", Bool.false => "bad" }
`;

// Runs the program on the targets, both unless told otherwise, C with LUMO_CHECK, and expects main to return one ok per
// Say and C to leak nothing.
const both = async (name: string, body: string, targets: readonly ("ts" | "c")[] = ["ts", "c"]): Promise<void> => {
  const lines = body.split("say(").length - 1;
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `tail-${name}.lumo`);
  await writeFile(file, `${prelude}${body}`);
  const runs = await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
    return { stdout, stderr };
  }));
  for (const { stdout } of runs) { assert.equal(stdout, "ok\n".repeat(lines)); }
  if (targets.includes("c")) {assert.equal(runs.at(targets.indexOf("c"))?.stderr, "lumo: 0 live objects\n");}
};

await test("self tail calls in match arms, through mut parameters and at a generic bound run a million deep", { skip: skipC }, async () => {
  await both("self", `fn count(at: usize, n: usize): usize = match at == 1000000 { Bool.true => n, Bool.false => count(at + 1, n + 1) }
fn fill(mut b: Bytes, n: usize) = match n == 0 { Bool.true => (), Bool.false => { b.push(7); fill(mut b, n - 1) } }
fn same[T: PartialEq](x: T, y: T, n: usize): usize = match n == 0 { Bool.true => 0, Bool.false => match PartialEq.eq(x, y) { Bool.true => same(x, y, n - 1), Bool.false => n } }
fn main(): (String, String, String) = {
  let r1 = say(count(0, 0) == 1000000);
  let mut b = Bytes.empty();
  fill(mut b, 1000000);
  let r2 = say(b.len() == 1000000);
  let r3 = say(same(Bool.true, Bool.true, 1000000) == 0);
  (r1, r2, r3)
}
`);
});

// What the arms return follows the parameters, whichever an arm changes first, and buffer, which nothing reads after the
// Match, stays inside it; either would leave something to do after the self call.
await test("a self call that passes two mut parameters on loops, whatever order the arms change them in", { skip: skipC }, async () => {
  await both("two-mut", `fn pour(mut from: usize, mut to: usize, n: usize) = match n == 0 { Bool.true => (), Bool.false => { to = to + 1; from = from - 1; pour(mut from, mut to, n - 1) } }
fn take(mut from: usize, mut into: Bytes): Bool = match from == 0 { Bool.true => Bool.false, Bool.false => { from = from - 1; into = Bytes.empty(); into.push(1); Bool.true } }
fn clear(mut b: Bytes) = { b = Bytes.empty(); }
fn drain(mut from: usize, mut to: usize) = { let mut buffer = Bytes.empty(); match take(mut from, mut buffer) { Bool.true => { to = to + buffer.len(); clear(mut buffer); drain(mut from, mut to) }, Bool.false => () } }
fn main(): (String, String) = {
  let mut from = 1000000; let mut to = 0;
  pour(mut from, mut to, 1000000);
  let r1 = say(from == 0 && to == 1000000);
  let mut more = 1000000;
  drain(mut more, mut to);
  let r2 = say(more == 0 && to == 2000000);
  (r1, r2)
}
`);
});

// Each struct is larger than two registers, so C would pass it in memory of the caller's frame.
await test("functions that tail-call each other with structs swap them a million times", { skip: skipC }, async () => {
  await both("structs", `struct Span { bytes: Bytes, seen: usize }
fn there(left: Span, right: Span, n: usize): (Span, Span) = match n == 0 { Bool.true => (left, right), Bool.false => back(right, Span { bytes: left.bytes, seen: left.seen + 1 }, n - 1) }
fn back(left: Span, right: Span, n: usize): (Span, Span) = match n == 0 { Bool.true => (left, right), Bool.false => there(Span { bytes: right.bytes, seen: right.seen + 2 }, left, n - 1) }
fn main(): String = {
  let mut one = Bytes.empty(); one.push(1);
  let (left, right) = there(Span { bytes: one, seen: 0 }, Span { bytes: Bytes.empty(), seen: 0 }, 1000000);
  say(left.bytes.len() + right.bytes.len() == 1 && left.seen + right.seen == 1500000)
}
`);
});

// A cap's operation hands the structs it was given on to the fn that implements it.
await test("an operation that hands its structs on leaves its caller's frame whole", { skip: skipC }, async () => {
  await both("handed-on", `struct Wide { bytes: Bytes, n: usize }
cap Pull { fn pull(mut self: Self, mut into: Bytes, most: usize): usize; }
fn pull_wide(mut wide: Wide, mut into: Bytes, most: usize): usize = if wide.bytes.len() < most { wide.n = wide.n + 1; into = wide.bytes; 0 } else { wide.bytes = into; wide.n + most }
impl Wide: Pull { fn pull(mut self: Wide, mut into: Bytes, most: usize): usize = pull_wide(mut self, mut into, most); }
fn pulled[P: Pull](mut from: P, mut into: Bytes, n: usize): usize = if n == 0 { 0 } else { from.pull(mut into, n) + pulled(mut from, mut into, n - 1) }
fn main(): String = {
  let mut wide = Wide { bytes: "hello".into_bytes(), n: 1 }; let mut into = Bytes.empty();
  let first = wide.pull(mut into, 9);
  say(first + pulled(mut wide, mut into, 3) == 12)
}
`);
});

// The parameter is open, so it holds what it is named for, but each round passes on a Stack that also holds cells from grow's Alloc.
await test("a self call that passes a mut parameter holding more cells than it took loops", { skip: skipC }, async () => {
  await both("widened", `enum Stack { .empty, .push(usize, Stack) }
fn grow(mut s: Stack, n: usize) = match n == 0 { Bool.true => (), Bool.false => { s = Stack.push(n, s); grow(mut s, n - 1) } }
fn depth(s: Stack, d: usize): usize = match s { Stack.empty => d, Stack.push(_, rest) => depth(rest, d + 1) }
fn main(): String = { let mut s = Stack.empty; grow(mut s, 1000000); say(depth(s, 0) == 1000000) }
`);
});

await test("a self call under a constructor fills the cell's hole in a loop", { skip: skipC }, async () => {
  await both("context", `enum List[T] { .nil, .cons(T, List[T]) }
fn map[T, U](xs: List[T], f: box fn (T) -> U): List[U] = match xs { List.nil => List.nil, List.cons(x, rest) => List.cons(f(x), map(rest, f)) }
fn build(n: usize): List[usize] = match n == 0 { Bool.true => List.nil, Bool.false => List.cons(n, build(n - 1)) }
fn sum(xs: List[usize], acc: usize): usize = match xs { List.nil => acc, List.cons(x, rest) => sum(rest, acc + x) }
fn main(): String = say(sum(map(build(1000000), fn (x: usize): usize = x + 1), 0) == 500001500000)
`);
});

await test("an impl fn's self call through the handler lowering wraps around it loops", { skip: skipC }, async () => {
  await both("impl", `struct Down { n: usize }
impl Down: PartialEq {
  fn eq(left: Down, right: Down): Bool = match left.n == 0 { Bool.true => right.n == 0, Bool.false => PartialEq.eq(Down { n: left.n - 1 }, Down { n: right.n - 1 }) };
}
fn main(): String = say(PartialEq.eq(Down { n: 1000000 }, Down { n: 1000000 }))
`);
});

// The abort leaves 600,000 cells built, which the with's abort drops; dropping them must not recurse a cell at a time.
await test("an abort in the middle of filling a constructor context drops the cells built so far", { skip: skipC }, async () => {
  await both("context-abort", `cap Fail { fn! fail(code: usize): !; }
impl stop() = Fail abort usize { fn! fail(code: usize): ! = abort code; }
enum List[T] { .nil, .cons(T, List[T]) }
fn build{Fail}(n: usize): List[usize] = match n == 400000 { Bool.true => Fail.fail(n), Bool.false => match n == 0 { Bool.true => List.nil, Bool.false => List.cons(n, build(n - 1)) } }
fn sum(xs: List[usize], acc: usize): usize = match xs { List.nil => acc, List.cons(x, rest) => sum(rest, acc + x) }
fn total(n: usize): usize = { with Fail = stop(); sum(build(n), 0) }
fn main(): (String, String) = {
  let r1 = say(total(1000000) == 400000);
  let r2 = say(total(300000) == 45000150000);
  (r1, r2)
}
`);
});

// C still emits from LTIR, where these calls take a stack frame each.
await test("functions that tail-call each other, and tail calls through a function value, run a million deep on JavaScript", async () => {
  await both("mutual", `fn even(n: usize): Bool = match n == 0 { Bool.true => Bool.true, Bool.false => odd(n - 1) }
fn odd(n: usize): Bool = match n == 0 { Bool.true => Bool.false, Bool.false => even(n - 1) }
fn bounce(n: usize, k: box fn (usize) -> usize): usize = match n == 0 { Bool.true => 7, Bool.false => k(n - 1) }
fn ping(n: usize): usize = bounce(n, fn (m: usize): usize = ping(m))
fn main(): (String, String, String) = (say(even(1000000)), say(odd(1000001)), say(ping(1000000) == 7))
`, ["ts"]);
});

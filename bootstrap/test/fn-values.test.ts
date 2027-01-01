import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { reported } from "./reported.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};

const skip = await zigAvailable() ? false : "zig is unavailable through mise; skipping the programs of fn values";

// Each program's main returns the number beside it on both targets, and leaves no object live on C.
const programs: readonly (readonly [string, string, string])[] = [
  ["mut-rle", "4", "a stream whose fn writes the end lends itself to a closure"],
  ["mut-account", "37", "a transaction keeps or drops what the closure changed"],
  ["mut-visit", "63", "a visitor carries an accumulator of any type"],
  ["mut-sort", "6", "a comparison keeps state"],
  ["mut-each", "44", "a fn changes each item of a Vec"],
  ["mut-forms", "58", "mut and let stand in every signature: a field's box, an operation, a clause written in a with, a nested fn type"],
  ["loop", "1", "a function that hands its fn parameter on to itself loops"],
  ["allocates", "5", "a closure allocates"],
  ["calls-allocating", "1", "a closure calls a function that allocates"],
  ["named-allocates", "1", "a named function that allocates is passed by its name"],
  ["holds-vec", "3", "a fn value takes and returns a Vec whose layout its caller holds"],
  ["nested", "14", "a closure calls its own fn parameter, and a match calls one"],
  ["method-requirements", "23", "a call of a method hands over once what its type arguments make one"],
  ["let-may-abort", "7", "a closure a let holds may abort out of the fn that calls it"],
  ["with-impl-reads-changed", "2", "a clause written in a with reads the newest value of a name around it"],
  ["indexed", "49", "a Vec of fns is indexed by a literal"],
  ["instances", "142", "an instance at a fn type is found by what the type says"],
];

await Promise.all(programs.map(async ([name, expected, says]) => {
  await test(`fn values on both targets: ${says}`, { skip }, async () => {
    const file = path.resolve(root, "test", "fixtures", "fn-values", `${name}.lumo`);
    const [javascript, compiled] = await Promise.all([reported("ts", file), reported("c", file, { LUMO_CHECK: "1" })]);
    assert.equal(javascript.stdout, `${expected}\n`);
    assert.equal(compiled.stdout, javascript.stdout);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  });
}));

// Without the loop, JavaScript takes a trampoline's bounce for each round.
await test("a self call that hands a fn parameter on is a jump, not a call", async () => {
  const source = await readFile(path.resolve(root, "test", "fixtures", "fn-values", "loop.lumo"), "utf8");
  const emitted = emitC(toLtir(source, "lumo", { moduleName: "loop", core: await readCoreModules() }), { root: "loop" });
  assert.match(emitted, /static int32_t lumo_fn__L4loop5times\w*\(/u);
  assert.doesNotMatch(emitted, /return lumo_fn__L4loop5times\w*\(/u);
});

const refusals: readonly (readonly [string, RegExp])[] = [
  ["fn ap(f: fn(i32) -> i32): i32 = f(1) fn inc(mut x: i32): i32 = x fn main(): i32 = ap(inc)", /expected fn\(i32\) -> i32, got fn\(mut i32\) -> i32/u],
  ["fn ap(mut a: i32, f: fn(mut i32) -> i32): i32 = f(mut a) fn main(): i32 = { let mut a = 1; ap(mut a, fn(x: i32): i32 = x) }", /expected fn\(mut i32\) -> i32, got fn\(i32\) -> i32/u],
  ["fn ap(f: fn(i32) -> (i32, i32)): i32 = 1 fn main(): i32 = ap(fn(mut x: i32): i32 = x)", /expected fn\(i32\) -> \(i32, i32\), got fn\(mut i32\) -> i32/u],
  ["fn ap(mut a: i32, f: fn(mut i32) -> i32): i32 = f(a)", /this parameter is mut/u],
  ["fn ap(mut a: i32, f: fn(mut i32, mut i32)) = f(mut a, mut a)", /passed as mut or let twice/u],
  ["fn ap(f: fn(let i32)): i32 = { f(let r); r } fn main(): i32 = ap(fn(let r: i32) = ())", /let parameter r has no value on some path/u],
  ["fn ap(f: fn(i32)) = f(1) fn sum(mut t: i32) = ap(fn(x: i32) = { t = t + x; })", /a closure cannot change t, whose new value would not leave it; take it as a parameter of the closure: fn\(mut t: i32\)$/u],
  ["cap Log { fn log(): i32; } fn f(mut x: i32): i32 = { with Log { fn log(): i32 = { x = 2; x }; }; Log.log() }", /fn log written in a with cannot change x, whose new value would not leave it/u],
];
// A fn given where a fn type is written has to return, so the error says what may stop it and what to write, not the types of the backend.
const aborting: readonly (readonly [string, RegExp])[] = [
  ["fn ap(mut v: Vec[u8], f: fn(mut Vec[u8])) = f(mut v) fn main() = { let mut v = Vec[u8]#{1}; ap(mut v, fn(mut z: Vec[u8]) = z.push(5)) }", /^1:103: this fn may run out of memory, but a fn value has to return; handle it inside the fn: with AllocError = core\.trap_on_oom\(\);$/u],
  ["fn mk(x: i32): Vec[i32] = { let mut v: Vec[i32] = Vec.new(); v.push(x); v } fn ap(f: fn(i32) -> Vec[i32]): Vec[i32] = f(1) fn main(): i32 = ap(mk)[0]", /this fn may run out of memory/u],
  ["struct Bad { at: i32 } fn check{Raise[Bad]}(x: i32): i32 = if x > 3 { Raise.raise(Bad { at: x }) } else { x } fn ap(f: fn(i32) -> i32): i32 = f(1) fn main{Raise[Bad]}(): i32 = ap(fn(x: i32): i32 = check(x))", /this fn may raise Bad, but a fn value has to return; handle it inside the fn: with Raise\[Bad\] \{ … \};$/u],
  ["fn ap(f: fn(i32) -> i32): i32 = f(1) fn main(): i32 = { let f: box fn(i32) -> i32 = fn(n: i32): i32 = { let mut v: Vec[i32] = Vec.new(); v.push(n); v[0] }; ap(f) }", /this fn may abort, but a fn that returns is expected here$/u],
];
await test("a fn value that does not fit is refused in the program's own words", async () => {
  const core = await readCoreModules();
  for (const [source, message] of [...refusals, ...aborting]) { assert.throws(() => toLtir(source, "lumo", { core }), { message }); }
});

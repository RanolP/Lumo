import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

const core = await readCore();

const runMain = async (source: string, moduleName: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { core, moduleName }), { root: moduleName });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  if (module === undefined) { throw new Error("the emitted program does not export main"); }
  return module.main(() => ({}));
};

const shape = "enum Shape { .a(i32), .b(i32), .c }";

await test("Lumo: an or-pattern takes the arm when any alternative matches", async () => {
  const source = `enum C { .a, .b, .c }
fn code(c: C): i32 = match c { C.a | C.b => 1, C.c => 2 }
fn main(): i32 = code(C.a) * 100 + code(C.b) * 10 + code(C.c)`;
  const expected = 112;
  assert.equal(await runMain(source, "or-top"), expected);
});

await test("Lumo: an or-pattern nests and binds the same name in each alternative", async () => {
  const source = `${shape}
fn size(o: Option[Shape]): i32 = match o { Option.some(Shape.a(n) | Shape.b(n)) => n, Option.some(Shape.c) | Option.none => 0 }
fn main(): i32 = size(Option.some(Shape.a(3))) * 100 + size(Option.some(Shape.b(4))) * 10 + size(Option.none)`;
  const expected = 340;
  assert.equal(await runMain(source, "or-nested"), expected);
});

await test("Lumo: a let takes an or-pattern whose alternatives cover every value", async () => {
  const source = `enum Pair { .a(i32), .b(i32) }
fn get(p: Pair): i32 = { let (Pair.a(x) | Pair.b(x)) = p; x + 1 }
fn main(): i32 = get(Pair.a(1)) * 10 + get(Pair.b(5))`;
  const expected = 26;
  assert.equal(await runMain(source, "or-let"), expected);
});

await test("Lumo: a false guard goes on to the arms after it", async () => {
  const source = `fn f(o: Option[i32]): i32 = match o { Option.some(n) if n > 10 => 1, Option.some(n) => 2, Option.none => 3 }
fn main(): i32 = f(Option.some(20)) * 100 + f(Option.some(5)) * 10 + f(Option.none)`;
  const expected = 123;
  assert.equal(await runMain(source, "guard"), expected);
});

await test("Lumo: an earlier arm without a guard is not taken again after a later guard fails", async () => {
  const source = `${shape}
fn f(s: Shape): i32 = match s { Shape.c => 9, Shape.a(n) if n > 0 => 1, Shape.b(n) if n > 0 => 2, _ => 3 }
fn main(): i32 = f(Shape.a(1)) * 1000 + f(Shape.a(0)) * 100 + f(Shape.b(1)) * 10 + f(Shape.c)`;
  const expected = 1329;
  assert.equal(await runMain(source, "guard-chain"), expected);
});

await test("Lumo: a guard's assignment stays when the guard is false, for the arms after it", async () => {
  const source = `fn count(mut k: i32, o: Option[i32]): i32 = match o { Option.some(n) if { k = k + 1; n > 10 } => 100 + k, _ => k }
fn main(): i32 = { let mut k = 0; let first = count(mut k, Option.some(5)); let second = count(mut k, Option.some(50)); first * 1000 + second * 10 + k }`;
  // The first call's guard is false: k is 1 in the arm after it. The second's is true: k is 2 in its own arm.
  const expected = 2022;
  assert.equal(await runMain(source, "guard-assign"), expected);
});

await test("Lumo: a guard on an or-pattern is tried again for each alternative that matches", async () => {
  const source = `fn f(t: (i32, i32)): i32 = match t { (x, _) | (_, x) if x == 2 => x, _ => 0 }
fn main(): i32 = f((1, 2)) * 10 + f((1, 3))`;
  const expected = 20;
  assert.equal(await runMain(source, "or-guard"), expected);
});

// An arm that more than one leaf of the decision takes is a join point its leaves jump to, so its body is lowered once.
await test("Lumo: an arm that or-pattern alternatives or a failed guard reach is lowered once, as a join point", () => {
  const source = `${shape}
fn size(o: Option[Shape]): i32 = match o { Option.some(Shape.a(n) | Shape.b(n)) => n + 7, Option.some(Shape.c) | Option.none => 0 }
fn g(o: Option[i32]): i32 = match o { Option.some(x) if x > 10 => x, Option.some(x) if x > 5 => x + 100, _ => size(Option.none) + 9 }`;
  const lowered = print(toLtir(source, "lumo", { core, moduleName: "shared" }));
  assert.equal(lowered.match(/`7`/gu)?.length, 1);
  assert.equal(lowered.match(/`9`/gu)?.length, 1);
  assert.match(lowered, /jump arm/u);
  // The printed program reads back, as vesta reads it: a join's name is an LTIR name.
  assert.doesNotThrow(() => parse(lowered));
});

// A body no larger than a jump, here a variant without fields, is returned at each leaf that takes its arm: no join.
await test("Lumo: an arm whose body is a constant is not a join point", () => {
  const source = `${shape}
fn k(o: Option[Shape]): Bool = match o { Option.some(Shape.a(_)) | Option.none => Bool.true, _ => Bool.false }`;
  const lowered = print(toLtir(source, "lumo", { core, moduleName: "small" }));
  assert.doesNotMatch(lowered, /join/u);
});

await test("Lumo: a guarded match in a let's value falls through to the arms after it", async () => {
  const source = `fn f(o: Option[i32]): i32 = { let y = match o { Option.some(x) if x > 1 => x, _ => 0 }; y + 1 }
fn main(): i32 = f(Option.some(5)) * 100 + f(Option.some(1)) * 10 + f(Option.none)`;
  const expected = 611;
  assert.equal(await runMain(source, "guard-in-let"), expected);
});

await test("Lumo: or-pattern alternatives of a recursive enum share the body they reach", async () => {
  const source = `enum L { .nil, .cons(i32, L) }
fn head2(l: L): i32 = match l { L.cons(x, L.nil) | L.cons(_, L.cons(x, _)) => x, L.nil => 0 }
fn main(): i32 = head2(L.cons(4, L.nil)) * 100 + head2(L.cons(1, L.cons(6, L.nil))) * 10 + head2(L.nil)`;
  const expected = 460;
  assert.equal(await runMain(source, "or-recursive"), expected);
});

await test("Lumo: or-pattern alternatives must bind the same names at the same types", () => {
  assert.throws(() => toLtir(`${shape}\nfn f(s: Shape): i32 = match s { Shape.a(n) | Shape.b(m) => 0, Shape.c => 1 }`, "lumo", { core }), { message: /every alternative of an or-pattern binds the same names; n is not bound in each/u });
  assert.throws(() => toLtir("enum E { .a(i32), .b(Bool) }\nfn f(e: E): i32 = match e { E.a(n) | E.b(n) => 0 }", "lumo", { core }), { message: /mismatch|expected|i32|Bool/u });
});

await test("Lumo: an arm with a guard covers nothing for exhaustiveness", () => {
  assert.throws(() => toLtir("fn f(o: Option[i32]): i32 = match o { Option.some(n) if n > 0 => n, Option.none => 0 }", "lumo", { core }), { message: /non-exhaustive match; missing case: Option\.some\(_\) \(an arm with a guard covers nothing\)/u });
});

await test("Lumo: a guard is a Bool", () => {
  assert.throws(() => toLtir("fn f(o: Option[i32]): i32 = match o { Option.some(n) if n => n, _ => 0 }", "lumo", { core }), { message: /Bool|i32|mismatch|expected/u });
});

await test("Lumo: an or-pattern in let must cover every value", () => {
  assert.throws(() => toLtir(`${shape}\nfn f(s: Shape): i32 = { let (Shape.a(x) | Shape.b(x)) = s; x }`, "lumo", { core }), { message: /or-pattern in let does not cover every value; missing case: Shape\.c/u });
});

await test("Lumo: if is a keyword", () => {
  assert.throws(() => toLtir("fn f(if: i32): i32 = if", "lumo", { core }));
});

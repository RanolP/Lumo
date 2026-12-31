import type { PointerWidth } from "#src/types/integers.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { lines } from "./program.ts";
import { readCore } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();

const runMain = async (source: string, moduleName: string, options: { readonly pointerWidth?: PointerWidth } = {}): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { core, moduleName }), { ...options, root: moduleName });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  if (module === undefined) {throw new Error("the emitted program does not export main");}
  return module.main(() => ({}));
};

const exampleSource = await readFile(new URL("../examples/enum-match.lumo", import.meta.url), "utf8");

await test("Lumo: examples/enum-match.lumo emits JS whose main returns the code of the enum variant it computes", async () => {
  const blue = 2n;
  assert.equal(await runMain(exampleSource, "enum-match"), blue);
});

await test("Lumo: a type error carries its line and column", () => {
  assert.throws(() => toLtir("enum C { .a }\nfn f(): C = ()\n", "lumo", { core }), { message: /^2:13: /u });
});

await test("Lumo: integer-add calls add1 and returns 42 on TS", async () => {
  const source = await readFile(new URL("../examples/integer-add.lumo", import.meta.url), "utf8");
  const expected = 42;
  assert.equal(await runMain(source, "integer-add"), expected);
});

await test("Lumo: boxed pure and adding callbacks share a type and retain captured capabilities", async () => {
  const source = await readFile(new URL("../examples/captured-add.lumo", import.meta.url), "utf8");
  const incremented = 42;
  const unchanged = 41;
  assert.equal(await runMain(source, "captured-add"), incremented);
  assert.equal(await runMain(source.replace("run(inc(), 41)", "run(same(), 41)"), "captured-same"), unchanged);
});

await test("Lumo: i32 overflow traps instead of wrapping on TS", async () => {
  await assert.rejects(runMain("fn main(): i32 = 2147483647 + 1", "overflow"), /lumo: integer overflow/u);
});

await test("Lumo: addition runs for every concrete integer type on TS", async () => {
  const expected = 42;
  await Promise.all(["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"].map(async (type) => {
    const result = await runMain(`fn main(): ${type} = 41${type} + 1${type}`, `add-${type}`);
    assert.equal(result, type.endsWith("64") ? BigInt(expected) : expected);
  }));
});

await test("Lumo: subtraction groups left with addition, runs for every integer type, and traps below the minimum on TS", async () => {
  const grouped = 8;
  assert.equal(await runMain("fn main(): i32 = 10 - 3 + 1", "sub-grouped"), grouped);
  const chained = 6;
  assert.equal(await runMain("fn main(): i32 = 10 - 3 - 1", "sub-chain"), chained);
  const expected = 40;
  await Promise.all(["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"].map(async (type) => {
    const result = await runMain(`fn main(): ${type} = 41${type} - 1${type}`, `sub-${type}`);
    assert.equal(result, type.endsWith("64") ? BigInt(expected) : expected);
  }));
  await assert.rejects(runMain("fn main(): u8 = 1 - 2", "underflow"), /lumo: integer overflow/u);
  await assert.rejects(runMain("fn main(): i8 = 0i8 - 127i8 - 2i8", "signed-underflow"), /lumo: integer overflow/u);
});

await test("Lumo: examples/struct.lumo builds structs, reads fields by name and position, and takes them apart with let and match", async () => {
  const source = await readFile(new URL("../examples/struct.lumo", import.meta.url), "utf8");
  const expected = 37;
  assert.equal(await runMain(source, "struct"), expected);
});

await test("Lumo: examples/mut-let.lumo passes places to mut parameters, names let results, and keeps values assigned in match arms", async () => {
  const source = await readFile(new URL("../examples/mut-let.lumo", import.meta.url), "utf8");
  const expected = 42;
  assert.equal(await runMain(source, "mut-let"), expected);
});

await test("Lumo: a mut call updates its place before later operands read it, and cap operations take mut self", async () => {
  const expected = 42;
  assert.equal(await runMain("fn inc(mut x: i32): i32 = { x = x + 1; x } fn main(): i32 = { let a = 20; inc(mut a) + a }", "mut-order"), expected);
  assert.equal(await runMain("cap Gen { fn next(mut self: Self): i32; } impl i32: Gen { fn next(mut self: i32): i32 = { self = self + 1; self }; } fn run[T: Gen](g: T): i32 = { let x = g; Gen.next(mut x); Gen.next(mut x) } fn main(): i32 = run(40)", "mut-cap"), expected);
});

await test("Lumo: examples/ufcs.lumo calls cap operations as methods, passing places and temporaries to mut self", async () => {
  const source = await readFile(new URL("../examples/ufcs.lumo", import.meta.url), "utf8");
  const expected = 22;
  assert.equal(await runMain(source, "ufcs"), expected);
});

await test("Lumo: UFCS reaches core's caps, generic impls, field places, and let arguments", async () => {
  const expected = 42;
  assert.equal(await runMain("fn main(): i32 = { let a: u8 = 3; match a.eq(3) { Bool.true => 42, Bool.false => 0 } }", "ufcs-core"), expected);
  assert.equal(await runMain("cap Id { fn id(self: Self): i32; } impl[T] Option[T]: Id { fn id(self: Option[T]): i32 = 42; } fn main(): i32 = { let o = Option.some(1); o.id() }", "ufcs-generic"), expected);
  assert.equal(await runMain("struct C { n: i32 } struct W { c: C } cap Inc { fn inc(mut self: Self): i32; } impl C: Inc { fn inc(mut self: C): i32 = { self.n = self.n + 1; self.n }; } fn main(): i32 = { let w = W { c: C { n: 40 } }; w.c.inc(); w.c.inc() }", "ufcs-field"), expected);
  assert.equal(await runMain("struct S { v: i32 } cap Split { fn split(self: Self, let rest: i32): i32; } impl S: Split { fn split(self: S, let rest: i32): i32 = { rest = 40; self.v }; } fn main(): i32 = { let s = S { v: 2 }; let a = s.split(let r); a + r }", "ufcs-let"), expected);
});

await test("Lumo: examples/type-impl.lumo calls type impl and ext impl fns qualified and through UFCS", async () => {
  const source = await readFile(new URL("../examples/type-impl.lumo", import.meta.url), "utf8");
  const expected = 42;
  assert.equal(await runMain(source, "type-impl"), expected);
});

await test("Lumo: a type's own fn comes before a cap operation of the same name, and impl bounds reach its fns", async () => {
  const expected = 42;
  assert.equal(await runMain("struct C { n: i32 } cap Size { fn size(self: Self): i32; } impl C: Size { fn size(self: C): i32 = 0; } impl C { fn size(self: Self): i32 = 42; } fn main(): i32 = { let c = C { n: 1 }; c.size() }", "type-first"), expected);
  assert.equal(await runMain("struct W[T] { v: T } impl[T: PartialEq] W[T] { fn has(self: Self, x: T): Bool = self.v == x; } fn main(): i32 = { let w = W { v: 3u8 }; match w.has(3u8) { Bool.true => 42, Bool.false => 0 } }", "type-bound"), expected);
});

await test("Lumo: type impls and ext impls are rejected where the spec forbids them", () => {
  const cases: readonly (readonly [string, RegExp])[] = [
    ["impl Option[i64] { fn f(self: Self) = (); }", /distinct type parameters/u],
    ["struct P[A, B] { a: A, b: B } impl[T] P[T, T] { fn f(self: Self) = (); }", /distinct type parameters/u],
    ["impl[T] Option[T] { fn f(self: Self) = (); }", /written only where Option is declared; use ext impl/u],
    ["impl i32 { fn f(self: Self) = (); }", /which is core; use ext impl/u],
    ["struct C { n: i32 } ext impl C { fn f(self: Self) = (); }", /C is declared here/u],
    ["enum E { .a, .b } impl E { fn a(self: Self) = (); }", /fn a has the name of a variant of E/u],
    ["enum E { .a } impl E { fn f(self: Self) = (); } impl E { fn f(self: Self) = (); }", /duplicate fn f for E/u],
    ["struct C { n: i32 } impl C { fn new(n: i32): Self = C { n: n }; } fn main(): i32 = { let c = C { n: 1 }; c.new() }", /C has no function new/u],
    ["ext impl i32: Clock { }", /1:13: expected '\{', found ':'/u],
  ];
  for (const [source, message] of cases) { assert.throws(() => toLtir(source, "lumo", { core }), { message }); }
});

await test("Lumo: a generic function returns what a callback it was passed returns", async () => {
  const expected = 42;
  assert.equal(await runMain("fn apply[T, U](x: T, f: fn(T) -> U): U = f(x) fn main(): i32 = apply(41, fn(x: i32): i32 = x + 1)", "indirect-apply"), expected);
  assert.equal(await runMain("ext impl[T] Option[T] { fn map[U](self: Self, f: fn(T) -> U): Option[U] = match self { Option.some(v) => Option.some(f(v)), Option.none => Option.none }; } fn main(): i32 = match Option.some(41).map(fn(x: i32): i32 = x + 1) { Option.some(v) => v, Option.none => 0 }", "indirect-map"), expected);
});

await test("Lumo: mut and let are rejected where the spec forbids them", () => {
  const cases: readonly (readonly [string, RegExp])[] = [
    ["fn f(x: i32) = { x = 1; }", /only mut and let parameters are assigned/u],
    ["fn f(b: Bool, let r: i32) = match b { Bool.true => r = 1, Bool.false => () }", /let parameter r has no value on some path/u],
    ["fn f(let r: i32): i32 = r", /r is read before it has a value/u],
    ["fn inc(mut x: i32) = () fn main() = { let a = 1; inc(a) }", /this parameter is mut/u],
    ["fn two(mut x: (i32, i32), mut y: i32) = () fn main() = { let a = (1, 2); two(mut a, mut a.0) }", /passed as mut or let twice/u],
    ["fn f(let r: i32, x: i32) = { r = x; } fn main() = f(let r, r)", /unknown name r/u],
    ["fn f(mut x: i32) = { let g = fn(): i32 = x; }", /a closure cannot capture mut or let parameter x/u],
    ["fn f(mut x: i32) = { let g = fn() = { x = 1; }; }", /a closure cannot capture mut or let parameter x/u],
    ["fn inc(mut x: i32) = () fn main() = { let g = inc; }", /only called/u],
    ["cap Gen { fn next(mut self: Self): i32; } impl i32: Gen { fn next(self: i32): i32 = self; }", /unlike its operation/u],
  ];
  for (const [source, message] of cases) { assert.throws(() => toLtir(source, "lumo", { core }), { message }); }
});

await test("Lumo: *, / and % bind tighter than +, group left, and round toward zero on TS", async () => {
  const precedence = 14;
  assert.equal(await runMain("fn main(): i32 = 2 + 3 * 4", "mul-precedence"), precedence);
  const leftToRight = 50;
  assert.equal(await runMain("fn main(): i32 = 20 / 2 * 5", "div-left"), leftToRight);
  const truncated = -3;
  assert.equal(await runMain("fn main(): i32 = (0 - 7) / 2", "div-negative"), truncated);
  assert.equal(await runMain("fn main(): i32 = (0 - 7) % 2", "rem-negative"), -1);
  assert.equal(await runMain("fn main(): u8 = 255 / 255", "div-unsigned-maximum"), 1);
});

await test("Lumo: *, / and % run for every integer type, and trap on overflow and a zero divisor on TS", async () => {
  const expected = 42;
  await Promise.all(["u8", "u16", "u32", "u64", "usize", "i8", "i16", "i32", "i64", "isize"].map(async (type) => {
    const result = await runMain(`fn main(): ${type} = 6${type} * 7${type} + 86${type} / 2${type} % 42${type}`, `mul-${type}`);
    assert.equal(result, type.endsWith("64") ? BigInt(expected + 1) : expected + 1);
  }));
  await assert.rejects(runMain("fn main(): u8 = 16 * 16", "mul-overflow"), /lumo: integer overflow/u);
  await assert.rejects(runMain("fn main(): i32 = 1 / 0", "div-zero"), /lumo: division by zero/u);
  await assert.rejects(runMain("fn main(): u8 = 1 % 0", "rem-zero"), /lumo: division by zero/u);
  await assert.rejects(runMain("fn main(): i8 = (0i8 - 127i8 - 1i8) / (0i8 - 1i8)", "div-minimum"), /lumo: integer overflow/u);
  await assert.rejects(runMain("fn main(): i8 = (0i8 - 127i8 - 1i8) % (0i8 - 1i8)", "rem-minimum"), /lumo: integer overflow/u);
});

const money = "struct Money { cents: i64 }\nimpl Money: Add[Money] { type Output = Money; fn add(left: Money, right: Money): Money = Money { cents: left.cents + right.cents }; }\nimpl Money: Mul[i64] { type Output = Money; fn mul(left: Money, right: i64): Money = Money { cents: left.cents * right }; }\n";
const wrapping = "impl wrapping() = u8: Add[u8] { type Output = u8; fn add(left: u8, right: u8): u8 = match left < 255 - right { Bool.true => left + right, Bool.false => right - (255 - left) - 1 }; }\n";
await test("Lumo: a + b performs Add.add for the type of a, found as UFCS finds a cap operation, on TS", async () => {
  // Mul's R differs from Self, * binds tighter than +, and the result's Output is known at once for .cents.
  const cents = 700;
  assert.equal(await runMain(`${money}fn main(): i64 = (Money { cents: 150 } + Money { cents: 275 } * 2).cents`, "overload-money"), BigInt(cents));
  const doubled = 42;
  assert.equal(await runMain("fn twice[T: Add[T]](x: T): Add[T, T].Output = x + x\nfn main(): i64 = twice(21i64)", "overload-bound"), BigInt(doubled));
  const wrapped = 4;
  assert.equal(await runMain(`${wrapping}fn main(): u8 = { with Add[u8, u8] = wrapping(); 250 + 10 }`, "overload-with"), wrapped);
  assert.equal(await runMain('fn main(): String = "hello, " + "world"', "overload-string"), "hello, world");
  assert.throws(() => toLtir("fn f(a: String, b: String): String = a - b", "lumo", { core }), /Sub\[String, String, String\]\} in enclosing function, and no impl implements it/u);
});

await test("Lumo: boxing a global adding function captures its runtime requirements", async () => {
  const source = await readFile(new URL("../examples/captured-add.lumo", import.meta.url), "utf8");
  const global = `fn add1(x: i32): i32 = x + 1 ${source.replace("fn (x: i32): i32 = x + 1", "add1")}`;
  const expected = 42;
  assert.equal(await runMain(global, "captured-global"), expected);
  assert.equal(await runMain("fn add1(x: i32): i32 = x + 1 fn main(): i32 = { let f: box fn (i32) -> i32 = add1; f(41) }", "boxed-let"), expected);
  assert.equal(await runMain("fn add1(x: i32): i32 = x + 1 fn save(): box fn (i32) -> i32 = add1 fn main(): i32 = save()(41)", "boxed-result"), expected);
});

await test("Lumo: one LTIR program gives usize the width of each JS target it is emitted for", async () => {
  const program = toLtir("fn main(): usize = 4294967295 + 1", "lumo", { core, moduleName: "usize-width" });
  const runWith = async (pointerWidth: PointerWidth): Promise<unknown> => {
    const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { pointerWidth, root: "usize-width" }))}`);
    return module?.main(() => ({}));
  };
  const narrow = 32;
  const wide = 64;
  const u32Overflow = 4_294_967_296n;
  assert.equal(await runWith(wide), u32Overflow);
  await assert.rejects(runWith(narrow), /lumo: integer overflow/u);
  const expected = 42;
  assert.equal(await runMain("fn main(): usize = 41 + 1", "usize32", { pointerWidth: narrow }), expected);
  assert.throws(() => emit(toLtir(`fn main(): usize = ${u32Overflow}`, "lumo", { core }), { pointerWidth: narrow }), /does not fit usize on a 32-bit target/u);
});

// JS gives usize and isize 53 bits by default, so they run as numbers; a regression to bigint or to a wider range would let
// A sum past Number.MAX_SAFE_INTEGER round silently instead of trapping.
await test("Lumo: the default JS target runs usize and isize as 53-bit numbers that trap past their range", async () => {
  const counter = 4_294_967_296;
  assert.equal(await runMain("fn main(): usize = 4294967295 + 1", "usize53"), counter);
  await assert.rejects(runMain("fn main(): usize = 9007199254740991 + 1", "usize53-overflow"), /lumo: integer overflow/u);
  await assert.rejects(runMain("fn main(): isize = (0 - 4503599627370495 - 1) / (0 - 1)", "isize53-divide"), /lumo: integer overflow/u);
  assert.throws(() => emit(toLtir("fn main(): usize = 9007199254740992", "lumo", { core })), /does not fit usize on a 53-bit target/u);
});

await test("Lumo: large integer literals remain exact and overflow traps for u64", async () => {
  const expected = 18_446_744_073_709_551_615n;
  assert.equal(await runMain("fn main(): u64 = 18446744073709551614u64 + 1", "u64-exact"), expected);
  await assert.rejects(runMain("fn main(): u64 = 18446744073709551615u64 + 1", "u64-overflow"), /lumo: integer overflow/u);
  const separated = 42;
  assert.equal(await runMain("fn main(): i32 = 0_041i32 + 1", "integer-spelling"), separated);
});

await test("Lumo: captured runtime capabilities avoid source value and global names", async () => {
  const source = "fn runtimeTrap(): i32 = 0 fn make(runtimeTrap$: i32): box fn (i32) -> i32 = fn (runtimeAddi32i32i32: i32): i32 = runtimeAddi32i32i32 + runtimeTrap$ fn main(): i32 = make(1)(41)";
  const expected = 42;
  assert.equal(await runMain(source, "runtime-name-capture"), expected);
});

const callbackEnum = "enum Cb { .mk(box fn (i32) -> i32) }";
const capabilityRegressions = [
  ["named requirements serve addition before closure creation", "fn inc(): Cb = { let z = 0 + 1; Cb.mk(fn (x: i32): i32 = x + z) } fn main(): i32 = match inc() { Cb.mk(f) => f(41) }"],
  ["named requirements serve calls before closure creation", "fn add1(x: i32): i32 = x + 1 fn inc(): Cb = { let z = add1(0); Cb.mk(fn (x: i32): i32 = x + z) } fn main(): i32 = match inc() { Cb.mk(f) => f(41) }"],
  ["an unboxed adding closure receives the caller's runtime instances", "fn apply(f: fn (i32) -> i32, x: i32): i32 = f(x) fn main(): i32 = apply(fn (y: i32): i32 = y + 1, 41)"],
  ["a boxed closure keeps two captured Add instances distinct", "fn inc(): Cb = Cb.mk(fn (x: i32): i32 = { let c = 1i64 + 1i64; x + 1 }) fn main(): i32 = match inc() { Cb.mk(f) => f(41) }"],
  ["a boxed closure calls a captured boxed parameter", "fn ap(g: box fn (i32) -> i32): Cb = Cb.mk(fn (x: i32): i32 = g(x)) fn main(): i32 = match ap(fn (y: i32): i32 = y + 1) { Cb.mk(f) => f(41) }"],
  ["a boxed closure hands both Add instances to a two-width callee", "fn two(a: i32, b: i64): i32 = { let c = b + 1; a + 1 } fn inc(): Cb = Cb.mk(fn (x: i32): i32 = two(x, 1i64)) fn main(): i32 = match inc() { Cb.mk(f) => f(41) }"],
] satisfies readonly (readonly [string, string])[];

await Promise.all(capabilityRegressions.map(async ([name, source]: readonly [string, string]) => {
  await test(`Lumo: ${name}`, async () => {
    const expected = 42;
    assert.equal(await runMain(`${callbackEnum} ${source}`, name), expected);
  });
}));

await test("Lumo: tuple-alias example runs nested patterns, let destructuring and positions", async () => {
  const source = await readFile(new URL("../examples/tuple-alias.lumo", import.meta.url), "utf8");
  const expected = 62n;
  assert.equal(await runMain(source, "tuple-alias"), expected);
});

await test("Lumo: tuple patterns retain shadowing, rest drops, unit and generic positions", async () => {
  const expected = 42;
  const source = "fn first[A, B](p: (A, B)): A = p.0 fn main(): i32 = { let x = 1; let (x, (_, ..)) = (41, (0, 2)); let () = (); first((x + 1, ())) }";
  assert.equal(await runMain(source, "tuple-scope"), expected);
});
await test("Lumo: tuple patterns dispatch inside a constructed multi-variant enum", async () => {
  const expected = 42;
  assert.equal(await runMain("enum E { .a((i32,)), .b } fn main(): i32 = match E.a((42,)) { E.a((x,)) => x, E.b => 0 }", "tuple-variant"), expected);
});
await test("Lumo: tuples preserve captured adding callbacks through positional access", async () => {
  const expected = 42;
  const source = "type Call[A] = (box fn(A) -> A,) fn make(x: i32): Call[i32] = (fn (y: i32): i32 = x + y,) fn main(): i32 = { let (f,) = make(1); f(41) }";
  assert.equal(await runMain(source, "tuple-capture"), expected);
});

await test("Lumo: a let or a mut parameter holding one variant still has its enum type", async () => {
  const expected = 42;
  const source = "enum B { .t, .f } fn pick(mut x: B): i32 = { x = B.t; match x { B.t => 40, B.f => 0 } } fn main(): i32 = { let y = B.f; let n = pick(mut y); match y { B.f => 0, B.t => n + 2 } }";
  assert.equal(await runMain(source, "let-enum"), expected);
});

await test("Lumo: functions that return boxes pass to generic fn parameters by eta expansion", async () => {
  const expected = 42;
  const adder = "fn adder(n: i32): box fn(i32) -> i32 = fn(x: i32): i32 = x + n fn apply[T, U](x: T, f: fn(T) -> U): U = f(x)";
  assert.equal(await runMain(`${adder} fn main(): i32 = (apply(40, adder))(2)`, "eta-apply"), expected);
  const pass = "fn pass(g: box fn() -> i32): box fn() -> i32 = g fn apply[T, U](x: T, f: fn(T) -> U): U = f(x) fn run(b: box fn() -> i32): i32 = (apply(b, pass))()";
  assert.equal(await runMain(`${pass} fn main(): i32 = run(fn(): i32 = 42)`, "eta-pass"), expected);
  const map = "struct W[T] { v: T } impl[T] W[T] { fn map[U](self: Self, f: fn(T) -> U): W[U] = W { v: f(self.v) }; }";
  assert.equal(await runMain(`${adder} ${map} fn main(): i32 = { let w = W { v: 40 }; (w.map(adder).v)(2) }`, "eta-map"), expected);
});

await test("Lumo: string literals are Strings that compare by scalar value on TS", async () => {
  const source = await readFile(new URL("../examples/string-compare.lumo", import.meta.url), "utf8");
  const code = emit(toLtir(source, "lumo", { core, moduleName: "string-compare" }), { root: "string-compare" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  assert.deepEqual(lines(module?.main(() => ({}))), ["true", "true", "true", "true", "true", "false", String.raw`raw \n and \#(kept)`, 'tab\there, quote " and `ticks`']);
});


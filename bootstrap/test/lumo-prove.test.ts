// Proving ensures (lumo.typ, 계약): what is accepted, and each way a false ensures could slip through, rejected.
import { ModuleError } from "#src/module-error.ts";
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const link = (source: string, { util = "", coreSource = core }: { readonly util?: string; readonly coreSource?: string } = {}): void => {
  const modules = [{ name: "demo", package: "demo", source: `${source}fn main(): i32 = 1\n` }, { name: "core", package: "core", source: coreSource }, ...util === "" ? [] : [{ name: "demo.util", package: "demo", source: util }]];
  linkLmir(modules, "demo");
};
const proved = (source: string): void => { link(source); };
const rejected = (source: string, clause = "return", options: { readonly util?: string; readonly coreSource?: string } = {}): void => {
  assert.throws(() => { link(source, options); }, { message: new RegExp(`ensures( ${clause})? is (not established|not decided)`, "u") });
};

await test("the facts of branches, lets, calls and integer operations prove an ensures", () => {
  proved("fn max(a: i32, b: i32): i32 ensures return >= a, ensures return >= b = if a < b { b } else { a }\n");
  proved("fn f(x: u8): u8 ensures return > 0 = if x > 0 && x < 10 { x } else { 1 }\n");
  proved("fn f(x: u8): u8 ensures return > 0 = if !(x == 0) || x > 3 { x } else { 1 }\n");
  proved("fn f(x: u8): u8 ensures return != 0 = match x { n if n > 0 => n, _ => 1 }\n");
  proved("fn f(x: u8): u8 ensures return === x + 1 = { let y = x + 1; y }\n");
  proved("fn pos(x: u8): u8 ensures return > 0 = if x > 0 { x } else { 1 }\nfn f(x: u8): u8 ensures return > 0 = pos(x)\n");
  proved("fn f(x: u8): u8 ensures a: return === x, ensures return === x = x\n");
  proved("fn boom(): ! = boom()\nfn f(x: u8): u8 ensures return === 0 = if x == 0 { x } else { boom() }\n");
  proved("fn f(mut y: u8): u8 ensures return === 0 = { y = 0; y }\n");
  proved("fn g(x: u8): u8 = x\nfn f(x: u8): Bool ensures return = g(x) == g(x)\n");
});

await test("negating an integer is subtracting it from 0", () => {
  proved("fn f(x: i32): i32 ensures return >= 0, ensures return === x || return === -x = if x < 0 { -x } else { x }\n");
  rejected("fn f(x: i8): i8 ensures return > 0 = -x\n");
});

await test("a branch's facts stay in the branch", () => {
  rejected("fn f(x: u8): u8 ensures return < 10 = { let y = if x < 10 { x } else { 0 }; x }\n");
  rejected("fn f(o: Option[u8]): u8 ensures return < 5 = { let seen = match o { Option.some(n) => if n < 5 { n } else { 0 }, Option.none => 0 }; match o { Option.some(n) => n, Option.none => seen } }\n");
});

await test("a recursive fn's ensures is a fact only after the recursive call", () => {
  rejected("fn f(n: u8): Bool ensures return = if n == 0 { Bool.false } else { f(n - 1) }\n");
});

await test("an assignment leaves no old fact on the new value", () => {
  rejected("fn f(mut y: u8): u8 ensures return < 5 = if y < 5 { y = 100; y } else { 0 }\n");
  rejected("struct P { n: u8 }\nfn f(mut p: P): u8 ensures return < 5 = if p.n < 5 { p.n = 100; p.n } else { 0 }\n");
  rejected("fn f(x: u8, mut y: u8): u8 ensures return === x = { y = x; y = 0; y }\n");
  rejected("struct P { n: u8 }\nfn f(mut p: P): u8 ensures return === 1 = { p = P { n: 1 }; p.n = 2; p.n }\n");
});

await test("a call with an effect or a mut argument gives a new value each time", () => {
  const clock = "cap Clock { fn now(): u64; }\nfn now{Clock}(): u64 = Clock.now()\n";
  rejected(`${clock}fn f{Clock}(): Bool ensures return = Clock.now() == Clock.now()\n`);
  rejected(`${clock}fn f{Clock}(): u64 ensures return === now() = now()\n`);
  rejected("fn next(mut x: u8): u8 = { x = x + 1; x }\nfn f(): Bool ensures return = { let mut a = 0; let first = next(mut a); let second = next(mut a); first == second }\n");
});

await test("a read of memory written in between gives a new value", () => {
  rejected("fn f(mut v: Vec[u8]): Bool ensures return = { let a = v[0]; v.set(0, 9); a == v[0] }\n");
  rejected("fn first(v: Vec[u8]): u8 = v[0]\nfn f(mut v: Vec[u8]): Bool ensures return = { let a = first(v); v.set(0, 9); a == first(v) }\n");
});

await test("an error in another module than the one compiled names it", () => {
  const weakened = core.replace("match valid == bytes.len() {", "match valid <= bytes.len() {");
  assert.throws(() => { link("", { coreSource: weakened }); }, (error: unknown) => error instanceof ModuleError && error.module === "core" && /^\d+:\d+: the where of Utf8Bytes/u.test(error.message));
});

await test("a report names a fn as it was written", () => {
  assert.throws(() => { link("fn big(x: u8): Bool = x > 9\nfn f(x: u8): u8 ensures return === 0 = if big(x) { x } else { 0 }\n"); }, /\n +big\(x\)/u);
});

await test("a report says && as it was written", () => {
  assert.throws(() => { link("fn f(x: u8): u8 ensures return === 0 = if x > 0 && x < 10 { x } else { 0 }\n"); }, /\n +\(0 < x\) && \(x < 10\)$/u);
});

await test("a goal that takes too many steps is reported as undecided", () => {
  // Nine values below eight, each unlike every other: there are none, but seeing it takes a case for each order.
  const names = "a b c d e f g h i".split(" ");
  const conditions = [...names.map((name) => `${name} < 8`), ...names.flatMap((name, index) => names.slice(index + 1).map((other) => `${name} != ${other}`))];
  const source = `fn f(${names.map((name) => `${name}: u8`).join(", ")}): u8 ensures return === 0 = if ${conditions.join(" && ")} { 1 } else { 0 }\n`;
  assert.throws(() => { link(source); }, /ensures is not decided: step limit reached after \d+ steps/u);
});

// The contracts that were refused while nothing proved them.
await test("a well-typed contract that is proved is accepted", () => {
  proved("fn f(x: i32): i32 ensures return === x = x\n");
  proved("struct S { x: i32 } where x > 0\n");
  proved("struct S { x: i32 }\nimpl S { fn get(self: Self): i32 ensures return === self.x = self.x; }\n");
});

await test("a caller sees the written ensures and never the body", () => {
  rejected("fn one(): u8 = 1\nfn f(): u8 ensures return === 1 = one()\n");
  rejected("fn pos(): u8 ensures return > 0 = 1\nfn f(): Bool ensures return = pos() == 1\n");
  rejected("fn pos(x: u8): u8 ensures return > 0 = if x > 0 { x } else { 1 }\nfn f(x: u8): u8 ensures pos(x) > 0 = x\n");
});

await test("an imported fn's ensures is proved before a caller takes it", () => {
  const source = "import demo.util\nfn f(): u8 ensures return > 0 = util.pos()\n";
  link(source, { util: "fn pos(): u8 ensures return > 0 = 1\n" });
  rejected(source, "return", { util: "fn pos(): u8 ensures return > 0 = 0\n" });
});

await test("what the prover does not understand is unknown", () => {
  rejected("fn f(x: u8): u8 ensures return === x / 1 = x\n");
  rejected("fn f(x: u8): u8 ensures return === x = { let g = fn(y: u8): u8 = y; let h = g; x + 0 * 1 - 0 + 0 / 1 }\n");
});

await test("an impl a with chose gives no arithmetic facts", () => {
  rejected("impl wrap() = u8: Add[u8, u8] { type Output = u8; fn add(left: u8, right: u8): u8 = 0; }\nfn f(x: u8): u8 ensures return >= x = { with Add[u8, u8, u8] = wrap(); x + 1 }\n");
  rejected("fn g(x: u8): u8 ensures return > x = x + 1\nfn main2(): u8 = { with IntAdd[u8, u8, u8] { fn trapping_add(left: u8, right: u8): u8 = 0; }; g(1) }\n");
});

await test("contracts nothing proves yet are refused", () => {
  for (const source of ["cap C { fn f(x: i32): i32 ensures return > x; }\n", "cap C { fn g(x: i32): i32; }\nfn f(): i32 = { with C { fn g(x: i32): i32 ensures return === x = x; }; C.g(1) }\n"]) {
    assert.throws(() => { proved(source); }, /contracts cannot be proved yet/u);
  }
  assert.throws(() => { proved("fn f(mut x: u8): u8 ensures return === x = x\n"); }, /cannot yet read the mut parameter x/u);
});

await test("weakening a branch of core's byte reads breaks their ensures", () => {
  const source = "fn f(x: u8): u8 = x\n";
  for (const [written, weakened] of [["match at < self.len() {", "match at <= self.len() {"], ["Option.none => Bool.false,\n  Option.some(b)", "Option.none => Bool.true,\n  Option.some(b)"], ["(128, 191)) && utf8_continuations", "(128, 191)) || utf8_continuations"]]) {
    assert.ok(core.includes(written));
    rejected(source, "within", { coreSource: core.replace(written, weakened) });
  }
});

const range = "struct Range { from: u8, to: u8 } where from <= to\n";
const unmet = (source: string, options: { readonly util?: string; readonly coreSource?: string } = {}): void => {
  assert.throws(() => { link(source, options); }, /the where of \w+ is not (?:established|decided)/u);
};

await test("a struct's where is a fact of a value that arrives and proved of one that leaves", () => {
  proved(`${range}fn width(r: Range): u8 ensures return === r.to - r.from = r.to - r.from\n`);
  proved(`${range}fn low(r: Range): Bool ensures return = r.from <= r.to\n`);
  proved(`${range}struct Pair { inner: Range }\nfn f(p: Pair): Bool ensures return = p.inner.from <= p.inner.to\n`);
  proved(`${range}fn f(mut r: Range): () = { r.from = r.to; }\n`);
  // Broken between two assignments, whole again where it leaves.
  proved(`${range}fn f(mut r: Range): () = { r.from = 255; r.to = 255; }\n`);
});

await test("a where is proved wherever a value leaves", () => {
  const broken = "Range { from: 2, to: 1 }";
  unmet(`${range}fn f(): Range = ${broken}\n`);
  unmet(`${range}fn g(r: Range): u8 = 1\nfn f(): u8 = g(${broken})\n`);
  unmet(`${range}fn f(): Option[Range] = Option.some(${broken})\n`);
  unmet(`${range}fn f(): (Range, u8) = (${broken}, 1)\n`);
  unmet(`${range}struct Pair { inner: Range }\nfn f(): Pair = Pair { inner: ${broken} }\n`);
});

await test("a where is proved of a value captured, left in a mut parameter or handed to a handler", () => {
  const broken = "Range { from: 2, to: 1 }";
  unmet(`${range}fn f(): u8 = { let r = ${broken}; let g = fn(): u8 = r.from; 1 }\n`);
  unmet(`${range}fn f(mut r: Range): () = { r.from = 255; }\n`);
  unmet(`${range}fn f(r: Range): Range = { let g = fn(): Range = ${broken}; r }\n`);
  unmet(`${range}fn boom(r: Range): ! = boom(r)\nfn f(): u8 = boom(${broken})\n`);
  unmet(`${range}cap C { fn g(x: i32): u8; }\nfn f(): u8 = { let r = ${broken}; with C { fn g(x: i32): u8 = r.from; }; C.g(1) }\n`);
});

await test("a value the prover cannot check is refused", () => {
  assert.throws(() => { proved(`${range}cap Source { fn get(): Range; }\nfn f{Source}(): u8 = Source.get().from\n`); }, /cannot be checked yet/u);
});

await test("a where another module could break is proved there too", () => {
  unmet("import demo.util\nfn f(): u8 = util.first(util.Range { from: 2, to: 1 })\n", { util: `${range}fn first(r: Range): u8 = r.from\n` });
});

await test("String.from_utf8 decodes only what it has checked", () => {
  const source = "fn f(x: u8): u8 = x\n";
  const branch = "match valid == bytes.len() {";
  assert.ok(core.includes(branch));
  unmet(source, { coreSource: core.replace(branch, "match valid <= bytes.len() {") });
  unmet(source, { coreSource: core.replace(branch, "match valid == valid {") });
});

// A name changes only when it is declared mut (lumo.typ, mut 이름).
import { checked, onBoth } from "./both-targets.ts";
import assert from "node:assert/strict";
import { lumo } from "./lumo.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

const point = "struct P { x: i32 } impl P { fn sum(self: Self): i32 = self.x; fn grow(mut self: Self) = { self.x = 1; }; } struct L { p: P } fn read(p: P): i32 = p.x fn add(mut p: P) = p.grow() ";
const plain = (name: string): RegExp => new RegExp(`${name} is not declared mut, so it keeps its value; write mut ${name}`, "u");
// Each way a name is changed, with the name's declaration left to fill in: accepted with mut, refused without.
const changes: readonly string[] = [
  "fn main(): i32 = { let MARKp = P { x: 0 }; p.grow(); p.x }",
  "fn main(): i32 = { let MARKp = P { x: 0 }; add(mut p); p.x }",
  "fn main(): i32 = { let MARKp = P { x: 0 }; p = P { x: 1 }; p.x }",
  "fn main(): i32 = { let MARKp = P { x: 0 }; p.x = 1; p.x }",
  "fn main(): i32 = { let MARKp = L { p: P { x: 0 } }; p.p.grow(); p.p.x }",
  "fn main(): i32 = { let MARKp = L { p: P { x: 0 } }; add(mut p.p); p.p.x }",
  "fn main(): i32 = { let (MARKp, q) = (P { x: 0 }, 1); p.grow(); p.x }",
  "fn main(): i32 = { let L { MARKp } = L { p: P { x: 0 } }; p.grow(); p.x }",
  "fn main(): i32 = match (L { p: P { x: 0 } }) { L { p: MARKp } => { p.grow(); p.x } }",
  "fn get(let out: P) = { out = P { x: 0 } } fn main(): i32 = { get(let MARKp); p.grow(); p.x }",
];
const refusals: readonly (readonly [string, RegExp])[] = [
  ["fn f(p: P) = p.grow()", /p is not declared mut, so it keeps its value; write mut p to give the new value back to the caller, or let mut p = p to change it here alone$/u],
  ["fn f(p: P) = add(mut p)", /p is not declared mut/u],
  ["impl L { fn f(self: Self) = self.p.grow(); }", /self is not declared mut/u],
  ["fn f(): i32 = { let mut p = P { x: 1 }; let p = p; p.grow(); p.x }", plain("p")],
  ["enum E { .a(i32), .b(i32) } fn f(e: E): i32 = match e { E.a(mut n) | E.b(n) => n }", /n is mut in one alternative of an or-pattern and not in another/u],
  ["fn f(l: L): i32 = { let L { mut p: q } = l; 1 }", /mut marks the name a pattern binds: write p: mut and the name/u],
  ["fn go(f: fn()) = f() fn f() = { let mut n = 1; go(fn() = { n = 2; }) }", /a closure cannot change n, whose new value would not leave it; take it as a parameter of the closure: fn\(mut n: i32\)$/u],
];

await test("only a name declared mut is given a new value, wherever it is declared and however it changes", async () => {
  const core = await readCoreModules();
  for (const change of changes) {
    toLtir(`${point}${change.replace("MARK", "mut ")}`, "lumo", { core });
    assert.throws(() => toLtir(`${point}${change.replace("MARK", "")}`, "lumo", { core }), { message: plain("p") }, change);
  }
  for (const [source, message] of refusals) { assert.throws(() => toLtir(`${point}${source}`, "lumo", { core }), { message }, source); }
});

// The program prints what went wrong and ends with 0 when nothing did.
await onBoth("mut names", async (target) => {
  const { stdout, stderr } = await lumo(["run", "--target", target, `${import.meta.dirname}/fixtures/mut-names/forms.lumo`], checked);
  assert.equal(stdout, "");
  if (target === "c") { assert.match(stderr, /^lumo: 0 live objects\n$/u); }
});

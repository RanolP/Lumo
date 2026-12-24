import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(source, "lumo", { moduleName: "demo", core }));
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};
// 21 doubled plus Pair(1, 2) shifted by 10 in its second place twice; 40 + 2 through two Wraps; 4 doubled.
const shifted = 64n;
const wrapped = 42n;
const doubled = 8n;
const plus = "cap Plus[R] { type Output; fn plus(left: Self, right: R): Output; }\n";
const plusI64 = "impl i64: Plus[i64] { type Output = i64; fn plus(left: i64, right: i64): i64 = left + right; }\n";
// Pair + i64 gives a Pair, so a caller that takes the result to be Self or R is wrong.
const pair = `${plus}${plusI64}enum Pair { .pair(i64, i64) }
impl Pair: Plus[i64] { type Output = Pair; fn plus(left: Pair, right: i64): Pair = match left { Pair.pair(a, b) => Pair.pair(a + right, b + right + right) }; }
fn twice[T: Plus[T]](x: T): Plus[T, T].Output = Plus.plus(x, x)
fn shift[T: Plus[i64]](x: T): T.Output = Plus.plus(x, 10i64)
fn second(p: Pair): i64 = match p { Pair.pair(_, b) => b }
`;
// Wrap[T] + Wrap[T] gives Wrap of what T + T gives, which the impl takes from its own bound.
const wrap = `${plus}${plusI64}enum Wrap[T] { .wrap(T) }
impl[T: Plus[T]] Wrap[T]: Plus[Wrap[T]] {
  type Output = Wrap[Plus[T, T].Output];
  fn plus(left: Wrap[T], right: Wrap[T]): Wrap[T.Output] = match (left, right) { (Wrap.wrap(a), Wrap.wrap(b)) => Wrap.wrap(Plus.plus(a, b)) };
}
fn unwrap(w: Wrap[Wrap[i64]]): i64 = match w { Wrap.wrap(Wrap.wrap(x)) => x }
`;

await test("an associated type is a cap's last type parameter, and a bound that leaves it unwritten adds a hidden one", () => {
  const printed = lower(`${pair}fn main(): i64 = 1\n`);
  assert.match(printed, /^cap _L4demo4Plus`Plus`\[_V0`Self`, _V1`R`, _V2`Output`\] /mu);
  assert.match(printed, /^fn _L4demo5twice`twice`\[_V0`T`, _V1`_Output0`\] \{_L4demo4Plus\[_V0, _V0, _V1\]\} \(%0`x`: _V0\): return _V1 :=$/mu);
  assert.match(printed, /^fn _L4demo8_I1_plus`_I1_plus` \{IntAdd\[i64, i64, i64\], Trap\} \(%0`left`: _L4demo4Pair, %1`right`: i64\): return _L4demo4Pair :=$/mu);
});

await test("a call infers associated types from the impl that meets its bound, through impls that require others", async () => {
  assert.equal(await run(`${pair}fn main(): i64 = { let a: i64 = twice(21i64); a + second(shift(Pair.pair(1, 2))) }\n`), shifted);
  assert.equal(await run(`${wrap}fn main(): i64 = unwrap(Plus.plus(Wrap.wrap(Wrap.wrap(40i64)), Wrap.wrap(Wrap.wrap(2i64))))\n`), wrapped);
  assert.match(lower(`${wrap}fn main(): i64 = unwrap(Plus.plus(Wrap.wrap(Wrap.wrap(40i64)), Wrap.wrap(Wrap.wrap(2i64))))\n`), /_L4demo8_I1_plus\[_L4demo4Wrap\[i64\], _L4demo4Wrap\[i64\]\]\{_L4demo4Plus\[_L4demo4Wrap\[i64\], _L4demo4Wrap\[i64\], _L4demo4Wrap\[i64\]\]: \{ impl1 \}\}/u);
});

await test("a bound may write its associated types, which the impl must then give", async () => {
  assert.equal(await run(`${plus}${plusI64}fn f[T: Plus[T, i64]](x: T): T.Output = Plus.plus(x, x)\nfn main(): i64 = f(4i64)\n`), doubled);
  assert.throws(() => lower(`${plus}${plusI64}fn f[T: Plus[T, i32]](x: T): T.Output = Plus.plus(x, x)\nfn main(): i32 = f(4i64)\n`), /type mismatch: expected i32, got i64/u);
});

await test("each impl gives every associated type of its cap once, and a cap gives none", () => {
  const fn = "fn plus(left: i64, right: i64): i64 = left";
  assert.throws(() => lower("cap P { type O = i64; fn p(x: Self): O; }\n"), /a cap's associated type takes no default/u);
  assert.throws(() => lower("cap P { type O; type O; fn p(x: Self): O; }\n"), /duplicate associated type O/u);
  assert.throws(() => lower(`${plus}impl i64: Plus[i64] { ${fn}; }\n`), /impl lacks type Output of Plus/u);
  assert.throws(() => lower(`${plus}impl i64: Plus[i64] { type Output = i64; type Extra = i64; ${fn}; }\n`), /Plus has no associated type Extra/u);
  assert.throws(() => lower(`${plus}impl i64: Plus[i64] { type Output = i64; type Output = i64; ${fn}; }\n`), /duplicate associated type Output/u);
  assert.throws(() => lower(`${plus}impl i64: Plus[i64] { type Output = i32; ${fn}; }\n`), /fn plus does not match its operation's signature/u);
});

await test("resolution matches impls on Self and the cap's arguments alone", () => {
  const other = "impl i64: Plus[i64] { type Output = i32; fn plus(left: i64, right: i64): i32 = 1; }\n";
  assert.throws(() => lower(`${plus}${plusI64}${other}fn main(): i32 = Plus.plus(1i64, 2i64)\n`), /two impls implement \{Plus\[i64, i64, /u);
});

await test("a projection names the one bound in scope that gives its member", () => {
  const minus = "cap Minus[R] { type Output; fn minus(left: Self, right: R): Output; }\n";
  assert.throws(() => lower(`${plus}fn f[T](x: T): T.Output = x\n`), /no bound in scope gives Output/u);
  assert.throws(() => lower(`${plus}${minus}fn f[T: Plus[T] + Minus[T]](x: T): T.Output = x\n`), /Output is ambiguous: Plus\[T, T, _Output0\] and Minus\[T, T, _Output1\] both give it/u);
  assert.match(lower(`${plus}${minus}fn f[T: Plus[T] + Minus[T]](x: T): Minus[T, T].Output = Minus.minus(x, x)\n`), /^fn _L4demo1f`f`\[_V0`T`, _V1`_Output0`, _V2`_Output1`\] .*: return _V2 :=$/mu);
});

await test("the enclosing bound, then the one impl that fits, fixes an integer literal before it takes its default type", () => {
  const printed = lower(`${plus}${plusI64}fn shift[T: Plus[i64]](x: T): T.Output = Plus.plus(x, 10)\nfn main(): i64 = Plus.plus(21, 21) + shift(1)\n`);
  assert.match(printed, /`plus`\(\{ %0 \}, \{ \{ `10` \} : i64 \}\)/u);
  // The one impl that fits is known, so the call goes to its fn, which the optimizer inlines; a perform of Plus would stay.
  assert.match(printed, /^fn _L4demo4main`main` .*\n {2}let %0 = \{ perform IntAdd\[i64, i64, i64\]`trapping_add`\(\{ \{ `21` \} : i64 \}, \{ \{ `21` \} : i64 \}\)/mu);
  const i32Impl = "impl i32: Plus[i32] { type Output = i32; fn plus(left: i32, right: i32): i32 = left + right; }\n";
  assert.match(lower(`${plus}${i32Impl}fn f{Plus[i64, i64]}(): Plus[i64, i64].Output = Plus.plus(1, 2)\n`), /`plus`\(\{ \{ `1` \} : i64 \}/u);
  assert.match(lower("fn main(): Bool = 1 < 2\n"), /\{ `1` \} : i32/u);
});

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
const partialEq = "cap PartialEq { fn eq(left: Self, right: Self): Bool; }\n";
const ordered = "cap Order[R] { fn before(left: Self, right: R): Bool; }\n";

await test("a cap that writes Self takes it as its first type parameter; one that does not keeps none", () => {
  const printed = lower(`${partialEq}cap Clock { fn now(): i32; }\nfn main(): i32 = 1\n`);
  assert.match(printed, /^cap _L4demo9PartialEq`PartialEq`\[_V0`Self`\] \{ `eq`: fn \(_V0, _V0\) -> return _L4core4Bool \}$/mu);
  assert.match(printed, /^cap _L4demo5Clock`Clock` \{ `now`: fn \(\) -> return i32 \}$/mu);
  assert.match(lower(`${ordered}fn main(): i32 = 1\n`), /^cap _L4demo5Order`Order`\[_V0`Self`, _V1`R`\] \{ `before`: fn \(_V0, _V1\) -> return _L4core4Bool \}$/mu);
});

await test("a bound is the effect whose Self is its parameter, and a call instantiates the callee's requirements", () => {
  const printed = lower(`${ordered}fn first[T: Order[i64]](a: T, b: i64): Bool = Order.before(a, b)\nfn second[U: Order[i64]](a: U): Bool = first(a, 1)\nfn third{Order[u8, i64]}(a: u8): Bool = second(a)\n`);
  assert.match(printed, /^fn _L4demo5first`first`\[_V0`T`\] \{_L4demo5Order\[_V0, i64\]\} .*\n {2}perform _L4demo5Order\[_V0, i64\]`before`/mu);
  assert.match(printed, /^fn _L4demo6second`second`\[_V0`U`\] \{_L4demo5Order\[_V0, i64\]\} /mu);
  assert.match(printed, /^fn _L4demo5third`third` \{_L4demo5Order\[u8, i64\]\} .*\n {2}\{ perform _L4demo5Order\[u8, i64\]`before`/mu);
});

await test("a bound must be met where the function is called", () => {
  assert.throws(() => lower(`${partialEq}fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)\nfn main(): Bool = same(1, 2)\n`), /call requires unnamed effect \{PartialEq\[i32\]\}/u);
  assert.throws(() => lower(`${partialEq}fn same[T](a: T, b: T): Bool = PartialEq.eq(a, b)\n`), /call requires unnamed effect \{PartialEq\[T\]\}/u);
});

await test("bounds name caps with Self, on function type parameters only, at the cap's arity", () => {
  assert.throws(() => lower("cap Clock { fn now(): i32; }\nfn f[T: Clock](a: T): T = a\n"), /cap Clock has no Self, so it cannot be a bound/u);
  assert.throws(() => lower(`${partialEq}enum Box[T: PartialEq] { .full(T) }\n`), /only a function's type parameters take bounds/u);
  assert.throws(() => lower(`${ordered}fn f[T: Order](a: T): T = a\n`), /cap Order takes 2 type argument\(s\), got 1/u);
  assert.throws(() => lower("fn f[T: Bool](a: T): T = a\n"), /the name after `:` in a bound or impl must be a cap/u);
});

// Core implements PartialOrd for i32; the program adds Ord above it.
const ord = "cap Ord: PartialOrd { fn cmp(left: Self, right: Self): Ordering; }\n";
const ordI32 = `${ord}impl i32: Ord { fn cmp(left: i32, right: i32): Ordering = match left < right { Bool.true => Ordering.less, Bool.false => match right < left { Bool.true => Ordering.greater, Bool.false => Ordering.equal } }; }\n`;
const below = "fn below[T: Ord](a: T, b: T): Bool = a < b\n";

await test("requiring a cap instance requires its supers, so a T: Ord function performs PartialOrd and its caller fills both", async () => {
  const generic = `${ordI32}${below}fn order[T: Ord](a: T, b: T): Ordering = Ord.cmp(a, b)
fn near[T: Ord](a: T, b: T): Option[Ordering] = match Ord.cmp(a, b) { Ordering.equal => a.partial_cmp(b), _ => Option.none }
`;
  assert.equal(await run(`${generic}fn main(): Bool = below(1, 2)\n`), "core#Bool.true");
  assert.equal(await run(`${generic}fn main(): Ordering = order(5, 3)\n`), "core#Ordering.greater=1");
  const main = "fn main(): Bool = match near(2, 2) { Option.some(Ordering.equal) => Bool.true, _ => Bool.false }\n";
  assert.equal(await run(`${generic}${main}`), "core#Bool.true");
  const printed = lower(`${generic}${main}`);
  assert.match(printed, /^cap _L4demo3Ord`Ord`\[_V0`Self`\] \{ `cmp`: fn \(_V0, _V0\) -> return _L4core8Ordering \}$/mu);
  assert.match(printed, /^fn _L4demo5below`below`\[_V0`T`\] \{_L4core10PartialOrd\[_V0\]\} /mu);
  assert.match(printed, /^fn _L4demo4near`near`\[_V0`T`\] \{_L4demo3Ord\[_V0\], _L4core10PartialOrd\[_V0\]\} /mu);
});

await test("an impl implements only its own cap, so a type without its super's impl fails where the call fills the super", () => {
  const source = `${ord}enum Light { .off, .on }\nimpl Light: Ord { fn cmp(left: Light, right: Light): Ordering = Ordering.equal; }\n${below}fn main(): Bool = below(Light.off, Light.on)\n`;
  assert.throws(() => lower(source), /5:19: call requires unnamed effect \{PartialOrd\[Light\]\} in enclosing function, and no impl implements it/u);
});

await test("an impl's bound and a cap without operations bring their supers too", async () => {
  const wrapped = `${ordI32}enum Wrap[T] { .wrap(T) }
impl[T: Ord] Wrap[T]: PartialOrd { fn partial_cmp(left: Wrap[T], right: Wrap[T]): Option[Ordering] = match (left, right) { (Wrap.wrap(x), Wrap.wrap(y)) => match x < y { Bool.true => Option.some(Ordering.less), Bool.false => Option.some(Ord.cmp(x, y)) } }; }
fn main(): Bool = Wrap.wrap(1) < Wrap.wrap(2)
`;
  assert.equal(await run(wrapped), "core#Bool.true");
  assert.equal(await run("cap Eq: PartialEq {}\nimpl i32: Eq {}\nfn same[T: Eq](a: T, b: T): Bool = a == b\nfn main(): Bool = same(3, 3)\n"), "core#Bool.true");
});

await test("a super is written without Self, never leads back to its cap, and is implicit exactly when its cap is", () => {
  assert.throws(() => lower("cap Ord: PartialOrd[Self] {}\nfn main(): i32 = 1\n"), /cap PartialOrd takes 1 type argument\(s\), got 2/u);
  assert.throws(() => lower("cap A: B { fn a(x: Self): i32; }\ncap B: A { fn b(x: Self): i32; }\nfn main(): i32 = 1\n"), /1:1: cap A is its own super cap/u);
  assert.throws(() => lower("cap A: A {}\nfn main(): i32 = 1\n"), /cap A is its own super cap/u);
  assert.throws(() => toLtir("fn main(): i32 = 1\n", "lumo", { moduleName: "demo", core: `${core}cap Halt: Trap { fn halt(): i32; }\n` }), /cap Halt is not implicit, so its super Trap may not be/u);
  assert.throws(() => toLtir("fn main(): i32 = 1\n", "lumo", { moduleName: "demo", core: `${core}#[builtins.implicit]\ncap Halt: PartialOrd { fn halt(x: Self): i32; }\n` }), /implicit cap Halt has a super PartialOrd that is not implicit/u);
});

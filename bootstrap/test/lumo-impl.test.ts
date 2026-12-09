import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(`${source}fn main(): i32 = 1\n`, "lumo", { moduleName: "demo", core }));
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};
// Core implements PartialEq and PartialOrd for its own types, so these tests use types of their own.
const light = "enum Light { .off, .on }\n";
const lightEq = `${light}impl Light: PartialEq { fn eq(left: Light, right: Light): Bool = match (left, right) { (Light.off, Light.off) => Bool.true, (Light.on, Light.on) => Bool.true, _ => Bool.false } }\n`;
const maybe = `${lightEq}enum Maybe[T] { .nothing, .just(T) }
fn maybe_eq[T: PartialEq](l: Maybe[T], r: Maybe[T]): Bool = match (l, r) { (Maybe.nothing, Maybe.nothing) => Bool.true, (Maybe.just(x), Maybe.just(y)) => PartialEq.eq(x, y), _ => Bool.false }
impl[T: PartialEq] Maybe[T]: PartialEq { fn eq(left: Maybe[T], right: Maybe[T]): Bool = maybe_eq(left, right) }
fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)
fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 10 }
`;

await test("an impl lowers to its methods, which require the impl's bounds, and no function builds its handler", () => {
  const printed = lower(maybe);
  assert.match(printed, /^fn _I0_eq \(%0: Light, %1: Light\): return _L4core4Bool :=$/mu);
  assert.match(printed, /^fn _I1_eq\[T\] \{_L4core9PartialEq\[T\]\} /mu);
  assert.doesNotMatch(printed, /^fn _I\d+\[/mu);
});

await test("a clause requires the implicit caps its method performs, and the caller passes them", () => {
  const printed = lower(`${light}impl Light: PartialOrd { fn partial_cmp(left: Light, right: Light): Option[Ordering] = { let s = 1i64 + 2i64; Option.none } }\nfn f(): Option[Ordering] = PartialOrd.partial_cmp(Light.on, Light.off)\n`);
  assert.match(printed, /^fn _I0_partial_cmp \{Add\[i64, i64, i64\], Trap\} /mu);
  assert.match(printed, /^fn f \{Add\[i64, i64, i64\], Trap\} .*\n {2}with \{ \{impl0: _L4core10PartialOrd\[Light\]\} = handler\[.*`partial_cmp`: fn \{Add\[i64, i64, i64\], Trap\} /mu);
});

await test("a named impl lowers like an unnamed one", () => {
  const printed = lower("import core\nimpl[T: PartialOrd] descending(T): PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = match PartialOrd.partial_cmp(left, right) { Option.some(o) => Option.some(core.reverse(o)), Option.none => Option.none } }\n");
  assert.match(printed, /^fn _I0_partial_cmp\[T\] \{_L4core10PartialOrd\[T\]\} \(%0: T, %1: T\): return _L4core6Option\[_L4core8Ordering\] :=$/mu);
});

await test("an impl implements each operation of its cap once, at the operation's signature", () => {
  assert.throws(() => lower(`${light}impl Light: PartialEq { }\n`), /impl lacks fn eq of PartialEq/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq(a: Light, b: Light): Bool = Bool.true, fn ne(a: Light, b: Light): Bool = Bool.true }\n`), /PartialEq has no operation ne/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq(a: Light, b: i64): Bool = Bool.true }\n`), /fn eq does not match its operation's signature/u);
  assert.throws(() => lower(`${light}impl Light: Bool { }\n`), /the name after `:` in a bound or impl must be a cap/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq{PartialEq[i64]}(a: Light, b: Light): Bool = Bool.true }\n`), /an impl's fn takes no type parameters or effects; write bounds on the impl/u);
});

// The helper code is 1 for true and 10 for false, so the sum tells which comparisons came out true.
const oneTrueTwoFalse = 21n;

await test("a call whose enclosing function lacks a requirement builds the unnamed impl, and the impls that impl requires", async () => {
  assert.equal(await run(`${maybe}fn main(): i64 = code(same(Maybe.just(Light.on), Maybe.just(Light.on))) + code(same(Maybe.just(Light.on), Maybe.nothing)) + code(PartialEq.eq(Light.off, Light.on))\n`), oneTrueTwoFalse);
  const printed = lower(`${maybe}fn f(): Bool = same(Maybe.just(Light.on), Maybe.nothing)\n`);
  // Each handler is written at the with, and a clause takes the impl built before it as a requirement rather than a capture.
  assert.match(printed, /^fn f \(\): return _L4core4Bool :=\n {2}with \{ \{impl0: _L4core9PartialEq\[Light\]\} = handler\[_L4core4Bool\] \{ _L4core9PartialEq\[Light\] \{ `eq`: fn \(%0: Light, %1: Light\): return _L4core4Bool := _I0_eq\(.*\{impl1: _L4core9PartialEq\[Maybe\[Light\]\]\} = handler\[_L4core4Bool\] \{ _L4core9PartialEq\[Maybe\[Light\]\] \{ `eq`: fn \{impl0: _L4core9PartialEq\[Light\]\} .*_I1_eq\[Light\]\{_L4core9PartialEq\[Light\]: \{ impl0 \}\}.* in same/mu);
});

await test("a requirement of the enclosing function comes before any impl", () => {
  assert.match(lower(`${lightEq}fn g[T: PartialEq](a: T): Bool = PartialEq.eq(a, a)\nfn f{PartialEq[Light]}(): Bool = g(Light.on)\n`), /^fn f \{_L4core9PartialEq\[Light\]\} \(\): return _L4core4Bool :=\n {2}g\[/mu);
});

await test("only one unnamed impl may meet a requirement, and it may not require itself", () => {
  assert.throws(() => lower(`${light}fn f(): Bool = PartialEq.eq(Light.on, Light.off)\n`), /call requires unnamed effect \{PartialEq\[Light\]\} in enclosing function, and no impl implements it/u);
  assert.throws(() => lower(`${lightEq}${lightEq.slice(light.length)}fn f(): Bool = PartialEq.eq(Light.on, Light.on)\n`), /two impls implement \{PartialEq\[Light\]\}/u);
  const step = "cap Step { fn next(it: Self): Self }\n";
  assert.throws(() => lower(`${step}impl[T: Step] T: Step { fn next(it: T): T = Step.next(it) }\nfn f(): i64 = Step.next(1i64)\n`), /the impl for \{Step\[i64\]\} requires itself/u);
  assert.throws(() => lower(`${light}impl[T: PartialOrd] descending(T): PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = Option.none }\nfn f(): Option[Ordering] = PartialOrd.partial_cmp(Light.on, Light.off)\n`), /no impl implements it/u);
});

await test("comparison operators call core's eq, ne, lt, le, gt and ge, through core's impls", async () => {
  const source = "fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 0 }\nfn main(): i64 = code(1 < 2) + code(3 <= 3) + code(5 > 9) + code(2 >= 7) + code(4 == 4) + code(4 != 4) + code(Bool.false < Bool.true) + code(Ordering.less >= Ordering.equal) + code(Option.some(2) > Option.none) + code(Option.some(Option.some(1)) == Option.some(Option.some(2)))\n";
  const trueOnes = 5n;
  const oneTrue = 1n;
  assert.equal(await run(source), trueOnes);
  assert.equal(await run("fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 0 }\nfn main(): i64 = code(1 + 1 == 2)\n"), oneTrue);
  assert.throws(() => lower("fn f(): Bool = 1 < 2 < 3\n"), /comparisons do not chain; use parentheses/u);
});

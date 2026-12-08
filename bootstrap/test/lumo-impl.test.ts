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
const boolEq = "impl Bool: PartialEq { fn eq(left: Bool, right: Bool): Bool = left }\n";

await test("an impl lowers to a function that builds a handler for any result type, whose clauses call its methods", () => {
  const printed = lower(`${boolEq}fn option_eq[T: PartialEq](l: Option[T], r: Option[T]): Bool = match (l, r) { (Option.some(x), Option.some(y)) => PartialEq.eq(x, y), _ => Bool.false }\nimpl[T: PartialEq] Option[T]: PartialEq { fn eq(left: Option[T], right: Option[T]): Bool = option_eq(left, right) }\n`);
  assert.match(printed, /^fn _I0\[R\] \(\): handler\[R\] for _L4core9PartialEq\[_L4core4Bool\] :=$/mu);
  assert.match(printed, /^fn _I1_eq\[T\] \{_L4core9PartialEq\[T\]\} /mu);
  assert.match(printed, /^fn _I1\[T, R\] \{e0: _L4core9PartialEq\[T\]\} \(\): handler\[R\] for _L4core9PartialEq\[_L4core6Option\[T\]\] at \{e0\} :=\n {2}handler\[R\] .*_I1_eq\[T\]\{_L4core9PartialEq\[T\]: \{ e0 \}\}/mu);
});

await test("a handler captures the implicit caps its methods perform", () => {
  const printed = lower("impl i64: PartialOrd { fn partial_cmp(left: i64, right: i64): Option[Ordering] = { let s = left + right; Option.none } }\n");
  assert.match(printed, /^fn _I0\[R\] \{e0: Add\[i64, i64, i64\], e1: Trap\} \(\): handler\[R\] for _L4core10PartialOrd\[i64\] at \{e0, e1\} :=$/mu);
});

await test("a named impl lowers like an unnamed one", () => {
  const printed = lower("import core\nimpl[T: PartialOrd] descending(T): PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = match PartialOrd.partial_cmp(left, right) { Option.some(o) => Option.some(core.reverse(o)), Option.none => Option.none } }\n");
  assert.match(printed, /^fn _I0\[T, R\] \{e0: _L4core10PartialOrd\[T\]\} \(\): handler\[R\] for _L4core10PartialOrd\[T\] at \{e0\} :=$/mu);
});

await test("an impl implements each operation of its cap once, at the operation's signature", () => {
  assert.throws(() => lower("impl Bool: PartialEq { }\n"), /impl lacks fn eq of PartialEq/u);
  assert.throws(() => lower("impl Bool: PartialEq { fn eq(a: Bool, b: Bool): Bool = a, fn ne(a: Bool, b: Bool): Bool = a }\n"), /PartialEq has no operation ne/u);
  assert.throws(() => lower("impl Bool: PartialEq { fn eq(a: Bool, b: i64): Bool = a }\n"), /fn eq does not match its operation's signature/u);
  assert.throws(() => lower("impl Bool: Bool { }\n"), /the name after `:` in a bound or impl must be a cap/u);
  assert.throws(() => lower("impl Bool: PartialEq { fn eq{PartialEq[i64]}(a: Bool, b: Bool): Bool = a }\n"), /an impl's fn takes no type parameters or effects; write bounds on the impl/u);
});

const optionEq = `${boolEq}fn option_eq[T: PartialEq](l: Option[T], r: Option[T]): Bool = match (l, r) { (Option.none, Option.none) => Bool.true, (Option.some(x), Option.some(y)) => PartialEq.eq(x, y), _ => Bool.false }
impl[T: PartialEq] Option[T]: PartialEq { fn eq(left: Option[T], right: Option[T]): Bool = option_eq(left, right) }
fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)
fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 10 }
`;

// The helper code is 1 for true and 10 for false, so the sum tells which comparisons came out true.
const oneTrueTwoFalse = 21n;

await test("a call whose enclosing function lacks a requirement builds the unnamed impl, and the impls that impl requires", async () => {
  assert.equal(await run(`${optionEq}fn main(): i64 = code(same(Option.some(Bool.true), Option.some(Bool.true))) + code(same(Option.some(Bool.true), Option.none)) + code(PartialEq.eq(Bool.false, Bool.true))\n`), oneTrueTwoFalse);
  const printed = lower(optionEq.replace("fn code", "fn f(): Bool = same(Option.some(Bool.true), Option.none)\nfn code"));
  assert.match(printed, /^fn f \(\): return _L4core4Bool :=\n {2}with \{ \{impl0: _L4core9PartialEq\[_L4core4Bool\]\} = _I0\[_L4core4Bool\]\(\), \{impl1: _L4core9PartialEq\[_L4core6Option\[_L4core4Bool\]\]\} = _I1\[_L4core4Bool, _L4core4Bool\]\{e0: \{ impl0 \}\}\(\) \} in same/mu);
});

await test("a requirement of the enclosing function comes before any impl", () => {
  assert.match(lower(`${boolEq}fn g[T: PartialEq](a: T): Bool = PartialEq.eq(a, a)\nfn f{PartialEq[Bool]}(): Bool = g(Bool.true)\n`), /^fn f \{_L4core9PartialEq\[_L4core4Bool\]\} \(\): return _L4core4Bool :=\n {2}g\[/mu);
});

await test("only one unnamed impl may meet a requirement, and it may not require itself", () => {
  assert.throws(() => lower("fn f(): Bool = PartialEq.eq(1, 2)\n"), /call requires unnamed effect \{PartialEq\[i32\]\} in enclosing function, and no impl implements it/u);
  assert.throws(() => lower(`${boolEq}${boolEq}fn f(): Bool = PartialEq.eq(Bool.true, Bool.true)\n`), /two impls implement \{PartialEq\[Bool\]\}/u);
  assert.throws(() => lower("impl[T: PartialOrd] T: PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = PartialOrd.partial_cmp(left, right) }\nfn f(): Option[Ordering] = PartialOrd.partial_cmp(1, 2)\n"), /the impl for \{PartialOrd\[i32\]\} requires itself/u);
  assert.throws(() => lower("impl[T: PartialOrd] descending(T): PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = Option.none }\nfn f(): Option[Ordering] = PartialOrd.partial_cmp(1, 2)\n"), /no impl implements it/u);
});

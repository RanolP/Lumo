import assert from "node:assert/strict";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(`${source}fn main(): i32 = 1\n`, "lumo", { moduleName: "demo", core }));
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

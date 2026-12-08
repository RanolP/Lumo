import assert from "node:assert/strict";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(source, "lumo", { moduleName: "demo", core }));
const partialEq = "cap PartialEq { fn eq(left: Self, right: Self): Bool }\n";
const ordered = "cap Order[R] { fn before(left: Self, right: R): Bool }\n";

await test("a cap that writes Self takes it as its first type parameter; one that does not keeps none", () => {
  const printed = lower(`${partialEq}cap Clock { fn now(): i32 }\nfn main(): i32 = 1\n`);
  assert.match(printed, /^cap PartialEq\[Self\] \{ `eq`: fn \(Self, Self\) -> return _L4core4Bool \}$/mu);
  assert.match(printed, /^cap Clock \{ `now`: fn \(\) -> return i32 \}$/mu);
  assert.match(lower(`${ordered}fn main(): i32 = 1\n`), /^cap Order\[Self, R\] \{ `before`: fn \(Self, R\) -> return _L4core4Bool \}$/mu);
});

await test("a bound is the effect whose Self is its parameter, and a call instantiates the callee's requirements", () => {
  const printed = lower(`${ordered}fn first[T: Order[i64]](a: T, b: i64): Bool = Order.before(a, b)\nfn second[U: Order[i64]](a: U): Bool = first(a, 1)\nfn third{Order[u8, i64]}(a: u8): Bool = second(a)\n`);
  assert.match(printed, /^fn first\[T\] \{Order\[T, i64\]\} .*\n {2}perform Order\[T, i64\]`before`/mu);
  assert.match(printed, /^fn second\[U\] \{Order\[U, i64\]\} /mu);
  assert.match(printed, /^fn third \{Order\[u8, i64\]\} .*\n {2}second\[u8\]/mu);
});

await test("a bound must be met where the function is called", () => {
  assert.throws(() => lower(`${partialEq}fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)\nfn main(): Bool = same(1, 2)\n`), /call requires unnamed effect \{PartialEq\[i32\]\}/u);
  assert.throws(() => lower(`${partialEq}fn same[T](a: T, b: T): Bool = PartialEq.eq(a, b)\n`), /call requires unnamed effect \{PartialEq\[T\]\}/u);
});

await test("bounds name caps with Self, on function type parameters only, at the cap's arity", () => {
  assert.throws(() => lower("cap Clock { fn now(): i32 }\nfn f[T: Clock](a: T): T = a\n"), /cap Clock has no Self, so it cannot be a bound/u);
  assert.throws(() => lower(`${partialEq}enum Box[T: PartialEq] { .full(T) }\n`), /only a function's type parameters take bounds/u);
  assert.throws(() => lower(`${ordered}fn f[T: Order](a: T): T = a\n`), /cap Order takes 2 type argument\(s\), got 1/u);
  assert.throws(() => lower("fn f[T: Bool](a: T): T = a\n"), /the name after `:` in a bound or impl must be a cap/u);
});

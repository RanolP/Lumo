import { linkLmir, toLtir } from "./linking.ts";
import assert from "node:assert/strict";
import { coreName } from "#src/link.ts";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const lower = (source: string): string => print(toLtir(`${source}fn main(): i32 = 1\n`, "lumo", { moduleName: "demo", core }));
const linked = (source: string): string => print(linkLmir([{ name: "demo", source: `${source}fn main(): i32 = 1\n`, package: "demo" }, { name: coreName, source: core, package: coreName }], "demo"));
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};
// Core implements PartialEq and PartialOrd for its own types, so these tests use types of their own.
const light = "enum Light { .off, .on }\n";
const lightEq = `${light}impl Light: PartialEq { fn eq(left: Light, right: Light): Bool = match (left, right) { (Light.off, Light.off) => Bool.true, (Light.on, Light.on) => Bool.true, _ => Bool.false }; }\n`;
const maybe = `${lightEq}enum Maybe[T] { .nothing, .just(T) }
fn maybe_eq[T: PartialEq](l: Maybe[T], r: Maybe[T]): Bool = match (l, r) { (Maybe.nothing, Maybe.nothing) => Bool.true, (Maybe.just(x), Maybe.just(y)) => PartialEq.eq(x, y), _ => Bool.false }
impl[T: PartialEq] Maybe[T]: PartialEq { fn eq(left: Maybe[T], right: Maybe[T]): Bool = maybe_eq(left, right); }
fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)
fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 10 }
`;

await test("an impl lowers to its methods, which require the impl's bounds, and no function builds its handler", () => {
  const printed = lower(maybe);
  assert.match(printed, /^fn _L4demo6_I0_eq`_I0_eq` \(%0`left`: _L4demo5Light, %1`right`: _L4demo5Light\): return _L4core4Bool :=$/mu);
  assert.match(printed, /^fn _L4demo6_I1_eq`_I1_eq`\[_V0`T`\] \{_L4core9PartialEq\[_V0\]\} /mu);
  assert.doesNotMatch(printed, /^fn _L4demo\d+_I\d+`_I\d+`\[/mu);
});

await test("a clause requires the implicit caps its method performs, and the caller passes them", () => {
  const printed = lower(`${light}impl Light: PartialOrd { fn partial_cmp(left: Light, right: Light): Option[Ordering] = { let s = 1i64 + 2i64; Option.none }; }\nfn cmp[T: PartialOrd](a: T, b: T): Option[Ordering] = PartialOrd.partial_cmp(a, b)\nfn f(): Option[Ordering] = cmp(Light.on, Light.off)\n`);
  assert.match(printed, /^fn _L4demo15_I0_partial_cmp`_I0_partial_cmp` \{IntAdd\[i64, i64, i64\], Trap\} /mu);
  // The optimizer calls the clause in place and inlines it, so what the caller passes shows as its own requirements.
  assert.match(printed, /^fn _L4demo1f`f` \{IntAdd\[i64, i64, i64\], Trap\} .*\n {2}\{ let %0 = \{ perform IntAdd\[i64, i64, i64\]`trapping_add`/mu);
});

await test("a named impl lowers like an unnamed one", () => {
  const printed = lower("import core\nimpl descending[T: PartialOrd]() = T: PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = match PartialOrd.partial_cmp(left, right) { Option.some(o) => Option.some(core.reverse(o)), Option.none => Option.none }; }\n");
  assert.match(printed, /^fn _L4demo15_I0_partial_cmp`_I0_partial_cmp`\[_V0`T`\] \{_L4core10PartialOrd\[_V0\]\} \(%0`left`: _V0, %1`right`: _V0\): return _L4core6Option\[_L4core8Ordering\] :=$/mu);
});

await test("an impl implements each operation of its cap once, at the operation's signature", () => {
  assert.throws(() => lower(`${light}impl Light: PartialEq { }\n`), /impl lacks fn eq of PartialEq/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq(a: Light, b: Light): Bool = Bool.true; fn ne(a: Light, b: Light): Bool = Bool.true; }\n`), /PartialEq has no operation ne/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq(a: Light, b: i64): Bool = Bool.true; }\n`), /fn eq does not match its operation's signature/u);
  assert.throws(() => lower(`${light}impl Light: Bool { }\n`), /the name after `:` in a bound or impl must be a cap/u);
  assert.throws(() => lower(`${light}impl Light: PartialEq { fn eq{PartialEq[i64]}(a: Light, b: Light): Bool = Bool.true; }\n`), /an impl's fn takes no type parameters or effects; write bounds on the impl/u);
});

// The helper code is 1 for true and 10 for false, so the sum tells which comparisons came out true.
const oneTrueTwoFalse = 21n;

await test("a call whose enclosing function lacks a requirement builds the unnamed impl, and the impls that impl requires", async () => {
  assert.equal(await run(`${maybe}fn main(): i64 = code(same(Maybe.just(Light.on), Maybe.just(Light.on))) + code(same(Maybe.just(Light.on), Maybe.nothing)) + code(PartialEq.eq(Light.off, Light.on))\n`), oneTrueTwoFalse);
  const source = `${maybe}fn f(): Bool = same(Maybe.just(Light.on), Maybe.nothing)\n`;
  // Each handler is written at the with, and a clause takes the impl built before it as a requirement rather than a capture.
  assert.match(linked(source), /^fn _L4demo1f`f` \(\): return _L4core4Bool :=\n {2}with \{ \{impl0: _L4core9PartialEq\[_L4demo5Light\]\} = handler\[_L4core4Bool\] \{ _L4core9PartialEq\[_L4demo5Light\] \{ `eq`: fn \(x0: _L4demo5Light, x1: _L4demo5Light\): return _L4core4Bool := _L4demo6_I0_eq\(.*\{impl1: _L4core9PartialEq\[_L4demo5Maybe\[_L4demo5Light\]\]\} = handler\[_L4core4Bool\] \{ _L4core9PartialEq\[_L4demo5Maybe\[_L4demo5Light\]\] \{ `eq`: fn \{impl0: _L4core9PartialEq\[_L4demo5Light\]\} .*_L4demo6_I1_eq\[_L4demo5Light\]\{_L4core9PartialEq\[_L4demo5Light\]: \{ impl0 \}\}.* in _L4demo4same\[/mu);
  // The optimizer inlines same and impl1's clause, which hands impl0 on by name, so only impl0 is left installed.
  assert.match(lower(source), /^fn _L4demo1f`f` \(\): return _L4core4Bool :=\n {2}with \{ \{impl0: _L4core9PartialEq\[_L4demo5Light\]\} = handler\[_L4core4Bool\] \{[^\n]*\} in \{ _L4demo8maybe_eq\[_L4demo5Light\]\{_L4core9PartialEq\[_L4demo5Light\]: \{ impl0 \}\}/mu);
});

await test("a requirement of the enclosing function comes before any impl", () => {
  assert.match(lower(`${lightEq}fn g[T: PartialEq](a: T): Bool = PartialEq.eq(a, a)\nfn f{PartialEq[Light]}(): Bool = g(Light.on)\n`), /^fn _L4demo1f`f` \{_L4core9PartialEq\[_L4demo5Light\]\} \(\): return _L4core4Bool :=\n {2}\{ perform _L4core9PartialEq\[_L4demo5Light\]`eq`/mu);
});

await test("only one unnamed impl may meet a requirement, and it may not require itself", () => {
  assert.throws(() => lower(`${light}fn f(): Bool = PartialEq.eq(Light.on, Light.off)\n`), /call requires unnamed effect \{PartialEq\[Light\]\} in enclosing function, and no impl implements it/u);
  assert.throws(() => lower(`${lightEq}${lightEq.slice(light.length)}fn f(): Bool = PartialEq.eq(Light.on, Light.on)\n`), /two impls implement \{PartialEq\[Light\]\}/u);
  const step = "cap Step { fn next(it: Self): Self; }\n";
  assert.throws(() => lower(`${step}impl[T: Step] T: Step { fn next(it: T): T = Step.next(it); }\nfn f(): i64 = Step.next(1i64)\n`), /the impl for \{Step\[i64\]\} requires itself/u);
  assert.throws(() => lower(`${light}impl descending[T: PartialOrd]() = T: PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = Option.none; }\nfn f(): Option[Ordering] = PartialOrd.partial_cmp(Light.on, Light.off)\n`), /no impl implements it/u);
});

await test("comparison operators call core's eq, ne, lt, le, gt and ge, through core's impls", async () => {
  const source = "fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 0 }\nfn main(): i64 = code(1 < 2) + code(3 <= 3) + code(5 > 9) + code(2 >= 7) + code(4 == 4) + code(4 != 4) + code(Bool.false < Bool.true) + code(Ordering.less >= Ordering.equal) + code(Option.some(2) > Option.none) + code(Option.some(Option.some(1)) == Option.some(Option.some(2)))\n";
  const trueOnes = 5n;
  const oneTrue = 1n;
  assert.equal(await run(source), trueOnes);
  assert.equal(await run("fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 0 }\nfn main(): i64 = code(1 + 1 == 2)\n"), oneTrue);
  assert.throws(() => lower("fn f(): Bool = 1 < 2 < 3\n"), /1:22: comparisons do not chain; use parentheses/u);
});

// Regression: lowering instantiated core.eq at `List at {c}` while impl lookup built PartialEq[List], so the two named
// One cap twice and the call found no handler; a cap's identity ignores the locality of its type arguments.
await test("== and PartialEq.eq compare values of a recursive type through its impl", async () => {
  const source = `enum List { .nil, .cons(i64, List) }
impl List: PartialEq { fn eq(left: List, right: List): Bool = match (left, right) { (List.nil, List.nil) => Bool.true, (List.cons(a, l), List.cons(b, r)) => match a == b { Bool.true => l == r, Bool.false => Bool.false }, _ => Bool.false }; }
fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 10 }
fn main(): i64 = code(List.cons(1, List.cons(2, List.nil)) == List.cons(1, List.cons(2, List.nil))) + code(List.cons(1, List.nil) != List.nil) + code(PartialEq.eq(List.cons(1, List.nil), List.cons(2, List.nil)))
`;
  const twoTrueOneFalse = 12n;
  assert.equal(await run(source), twoTrueOneFalse);
});

// A perform through an impl's variable resumes at what the handler holds and its arguments, not at the with that binds it,
// So an impl may hand back a list it was given, also through a generic function.
await test("an impl hands back a heap argument out of the with lowering builds", async () => {
  const source = `enum List { .nil, .cons(i64, List) }
cap Pick { fn pick(left: Self, right: Self): Self; }
impl List: Pick { fn pick(left: List, right: List): List = right; }
fn len(l: List): i64 = match l { List.nil => 0, List.cons(_, rest) => 1 + len(rest) }
fn first[T: Pick](a: T, b: T): T = Pick.pick(a, b)
fn main(): i64 = { let a = List.cons(1, List.nil); len(Pick.pick(List.nil, List.cons(1, List.cons(2, List.cons(3, List.nil))))) + len(first(List.nil, a)) }
`;
  // Three from the list Pick.pick hands back and one from the list first hands back.
  const threeAndOne = 4n;
  assert.equal(await run(source), threeAndOne);
});

await test("an impl returns a list it builds, also through a generic function", async () => {
  const source = `enum List { .nil, .cons(i64, List) }
cap Grow { fn grow(list: Self): Self; }
impl List: Grow { fn grow(list: List): List = List.cons(9, list); }
fn len(l: List): i64 = match l { List.nil => 0, List.cons(_, rest) => 1 + len(rest) }
fn twice[T: Grow](a: T): T = Grow.grow(Grow.grow(a))
fn main(): i64 = len(Grow.grow(List.nil)) + len(twice(List.cons(1, List.nil))) + len(twice(List.nil))
`;
  // One cell from the direct call, three and two from the generic ones.
  const six = 6n;
  assert.equal(await run(source), six);
});

// Core's unnamed impl compares i32 ascending; these named impls reverse it or pass it on, so each with shows which impl it used.
const named = `import core
impl descending() = i32: PartialOrd { fn partial_cmp(left: i32, right: i32): Option[Ordering] = match PartialOrd.partial_cmp(left, right) { Option.some(o) => Option.some(core.reverse(o)), Option.none => Option.none }; }
impl ascending() = i32: PartialOrd { fn partial_cmp(left: i32, right: i32): Option[Ordering] = PartialOrd.partial_cmp(left, right); }
impl rev[T: PartialOrd]() = T: PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = PartialOrd.partial_cmp(right, left); }
fn below[T: PartialOrd](a: T, b: T): Bool = a < b
fn code(b: Bool): i64 = match b { Bool.true => 1, Bool.false => 10 }
`;
// One comparison came out true and one false.
const oneTrueOneFalse = 11n;

await test("a with chooses a named impl for the rest of its block, ahead of the unnamed impl", async () => {
  assert.equal(await run(`${named}fn main(): i64 = code({ with PartialOrd[i32] = descending(); 1 < 2 }) + code(1 < 2)\n`), oneTrueOneFalse);
  // The with installs the named impl's handler around the block, and core's lt, inlined, performs at it: the optimizer
  // Turns that perform into a call of the named impl's clause, never core's.
  const chosen = lower(`${named}fn f(): Bool = { with PartialOrd[i32] = descending(); 1 < 2 }\n`).split("\n\n").find((declaration) => declaration.startsWith("fn _L4demo1f`f`"));
  assert.match(chosen ?? "", /_L4demo15_I0_partial_cmp\(/u);
  assert.doesNotMatch(chosen ?? "", /_L4core16_I\d+_partial_cmp|_L4core2lt\[/u);
});

await test("a generic function called in a with's block meets its bound by the chosen impl", async () => {
  assert.equal(await run(`${named}fn main(): i64 = code({ with PartialOrd[i32] = descending(); below(1, 2) }) + code(below(1, 2))\n`), oneTrueOneFalse);
});

await test("the innermost with wins", async () => {
  assert.equal(await run(`${named}fn main(): i64 = { with PartialOrd[i32] = descending(); code({ with PartialOrd[i32] = ascending(); 1 < 2 }) + code(1 < 2) }\n`), oneTrueOneFalse);
  // A later with for the same instance shadows an earlier one, as a let does.
  assert.equal(await run(`${named}fn main(): i64 = code({ with PartialOrd[i32] = descending(); with PartialOrd[i32] = ascending(); 1 < 2 }) + code({ with PartialOrd[i32] = ascending(); let x = 1; with PartialOrd[i32] = descending(); x < 2 })\n`), oneTrueOneFalse);
});

await test("a generic named impl takes its type parameters from the written instance, and its bounds are met where the with is", async () => {
  assert.equal(await run(`${named}fn main(): i64 = code({ with PartialOrd[i32] = rev(); 1 < 2 }) + code({ with PartialOrd[i32] = rev(); 2 < 1 })\n`), oneTrueOneFalse);
  // A with around the with meets the bound, so rev reverses descending; the enclosing function's bound meets it too.
  assert.equal(await run(`${named}fn main(): i64 = { with PartialOrd[i32] = descending(); code({ with PartialOrd[i32] = rev(); 1 < 2 }) + code(1 < 2) }\n`), oneTrueOneFalse);
  assert.equal(await run(`${named}fn f[T: PartialOrd](a: T, b: T): Bool = { with PartialOrd[T] = rev(); a < b }\nfn main(): i64 = code(f(1, 2)) + code(f(2, 1))\n`), oneTrueOneFalse);
  assert.match(lower(`${named}fn f[T: PartialOrd](a: T, b: T): Bool = { with PartialOrd[T] = rev(); a < b }\n`), /^fn _L4demo1f`f`\[_V0`T`\] \{_L4core10PartialOrd\[_V0\]\} /mu);
});

// Closures that compare, made under a bound or a with: less and lr return one, and lt passes one to a fn parameter.
const closures = `${named}fn call(f: box fn (i32, i32) -> Bool): Bool = f(1, 2)
fn apply(f: fn (i32, i32) -> Bool): Bool = f(1, 2)
fn less[T: PartialOrd](): box fn (T, T) -> Bool = fn (x: T, y: T): Bool = x < y
fn lr[T: PartialOrd](): box fn (T, T) -> Bool = { with PartialOrd[T] = rev(); fn (x: T, y: T): Bool = x < y }
fn pass[T](a: T, b: T, f: fn (T, T) -> Bool): Bool = f(a, b)
fn lt[T: PartialOrd](a: T, b: T): Bool = pass(a, b, fn (x: T, y: T): Bool = x < y)
`;

await test("a closure holds the impl a with around it chose, also once it leaves the with's block", async () => {
  assert.equal(await run(`${closures}fn main(): i64 = code({ with PartialOrd[i32] = descending(); apply(fn (x: i32, y: i32): Bool = x < y) }) + code(apply(fn (x: i32, y: i32): Bool = x < y))\n`), oneTrueOneFalse);
  assert.equal(await run(`${closures}fn down(): box fn (i32, i32) -> Bool = { with PartialOrd[i32] = descending(); fn (x: i32, y: i32): Bool = x < y }\nfn main(): i64 = code(call(down())) + code(call(fn (x: i32, y: i32): Bool = x < y))\n`), oneTrueOneFalse);
  // The later with shadows the earlier one, and rev's bound is met by the with outside it, as at the with.
  assert.equal(await run(`${closures}fn up(): box fn (i32, i32) -> Bool = { with PartialOrd[i32] = descending(); with PartialOrd[i32] = rev(); fn (x: i32, y: i32): Bool = x < y }\nfn down(): box fn (i32, i32) -> Bool = { with PartialOrd[i32] = rev(); with PartialOrd[i32] = descending(); fn (x: i32, y: i32): Bool = x < y }\nfn main(): i64 = code(call(up())) + code(call(down()))\n`), oneTrueOneFalse);
});

await test("a closure holds the enclosing function's bound, which its caller meets", async () => {
  assert.equal(await run(`${closures}fn main(): i64 = code({ with PartialOrd[i32] = descending(); lt(1, 2) }) + code(lt(1, 2))\n`), oneTrueOneFalse);
  assert.equal(await run(`${closures}fn main(): i64 = code({ with PartialOrd[i32] = descending(); call(less()) }) + code({ with PartialOrd[i32] = ascending(); call(less()) })\n`), oneTrueOneFalse);
  // In lr's with, PartialOrd[T] is rev, but the closure builds rev itself over the bound lr's caller meets: descending reversed.
  assert.equal(await run(`${closures}fn main(): i64 = code({ with PartialOrd[i32] = descending(); call(lr()) }) + code({ with PartialOrd[i32] = descending(); call(less()) })\n`), oneTrueOneFalse);
});

await test("a value that holds a handler built for a call or a with does not leave it", () => {
  assert.throws(() => lower(`${closures}fn f(): Bool = call(less())\n`), /the call returns a value that holds \{PartialOrd\[i32\]\}, which an impl meets only for the call/u);
  assert.throws(() => lower(`${closures}fn f(): Bool = call({ with PartialOrd[i32] = descending(); less() })\n`), /the with's block returns a value that holds \{PartialOrd\[i32\]\}, which the with meets only in its block/u);
});

await test("a type without an unnamed impl meets a requirement only inside a with", async () => {
  const ranked = `${light}fn rank(l: Light): u8 = match l { Light.off => 0, Light.on => 1 }\nimpl by_rank() = Light: PartialOrd { fn partial_cmp(left: Light, right: Light): Option[Ordering] = PartialOrd.partial_cmp(rank(left), rank(right)); }\n${named}`;
  assert.equal(await run(`${ranked}fn main(): i64 = code({ with PartialOrd[Light] = by_rank(); Light.off < Light.on }) + code({ with PartialOrd[Light] = by_rank(); below(Light.on, Light.off) })\n`), oneTrueOneFalse);
  assert.throws(() => lower(`${ranked}fn f(): Bool = Light.off < Light.on\n`), /call requires unnamed effect \{PartialOrd\[Light\]\} in enclosing function, and no impl implements it/u);
});

await test("a with names a visible named impl whose instance is the one written, as a statement followed by more", () => {
  assert.throws(() => lower(`${named}fn f(): Bool = { with PartialOrd[i64] = descending(); 1 < 2 }\n`), /impl descending implements \{PartialOrd\[i32\]\}, not \{PartialOrd\[i64\]\}/u);
  assert.throws(() => lower(`${named}fn f(): Bool = { with PartialOrd[i32] = upward(); 1 < 2 }\n`), /unknown impl upward/u);
  assert.throws(() => lower(`${lightEq}${named}fn f(): Bool = { with PartialEq[Light] = _I0(); Light.on == Light.off }\n`), /impl _I0 is unnamed; a with chooses only a named impl/u);
  assert.throws(() => lower(`${named}fn f(): Bool = { with Light = descending(); 1 < 2 }\n`), /unknown type Light/u);
  assert.throws(() => lower(`${light}${named}fn f(): Bool = { with PartialOrd[Light] = rev(); Light.on < Light.off }\n`), /call requires unnamed effect \{PartialOrd\[Light\]\} in enclosing function, and no impl implements it/u);
  assert.throws(() => lower(`${named}fn f(): Bool = { 1 < 2; with PartialOrd[i32] = descending(); }\n`), /a with is followed by the statements it applies to/u);
  assert.throws(() => lower(`${named}fn f(): Bool = with PartialOrd[i32] = descending(); 1 < 2\n`), /7:16: expected .*, found 'with'/u);
  assert.throws(() => lower("fn f(): i32 = { let with = 1; with }\n"), /1:21: expected 'mut', '_', `ident`, `lit.number`, '\(', '-', found 'with'/u);
});

// H(true) + h(false) below: 10 + 0 + 11 + 1000 when the clause aborts with 0, and 10 + (7 + 11) + 11 + 1000 when it
// Aborts with base + code.
const zeroAbortSum = 1021n;
const inlineAbortSum = 1039n;
const fail = "import core\ncap Fail { fn! fail(code: i64): !; }\nfn bump{Fail}(mut n: i64, stop: Bool) = { n = n + 1; match stop { Bool.true => Fail.fail(n), Bool.false => () } }\n";

await test("a with whose impl aborts makes its block's value the abort value and writes no mut place", async () => {
  // When h(true) aborts, n keeps 10 and r is 0; when h(false) returns, n is 11 and r is 1000.
  const zero = `${fail}impl zero() = Fail abort i64 { fn! fail(code: i64): ! = abort 0; }\nfn h(stop: Bool): i64 = { let mut n = 10; let r = { with Fail = zero(); bump(mut n, stop); 1000 }; n + r }\n`;
  assert.equal(await run(`${zero}fn main(): i64 = h(Bool.true) + h(Bool.false)\n`), zeroAbortSum);
  // An inline impl infers R from its block, and its clause sees the locals around the with.
  const inline = `${fail}fn h(stop: Bool): i64 = { let mut n = 10; let base = 7; let r = { with Fail { fn! fail(code: i64): ! = abort base + code; }; bump(mut n, stop); 1000 }; n + r }\n`;
  assert.equal(await run(`${inline}fn main(): i64 = h(Bool.true) + h(Bool.false)\n`), inlineAbortSum);
});

await test("abort is written only in a fn! clause of an impl that may abort", () => {
  const cap = "import core\ncap Fail { fn! fail(code: i64): !; }\n";
  assert.throws(() => lower(`${cap}fn f(): i64 = abort 1\n`), /abort is written only in a fn! fn of an impl that may abort: a named impl whose header ends in abort R, or one written in a with/u);
  assert.throws(() => lower("import core\ncap Ask { fn ask(): i64; }\nfn f(): i64 = { with Ask { fn ask(): i64 = abort 1; }; Ask.ask() }\n"), /operation ask is not fn!/u);
  assert.throws(() => lower(`${cap}impl zero() = Fail { fn! fail(code: i64): ! = abort 0; }\n`), /impl zero does not end its header in abort R/u);
  assert.throws(() => lower("import core\ncap Pick[T] { fn! pick(self: T): T; }\nimpl i64: Pick abort i64 { fn! pick(self: i64): i64 = abort 0; }\n"), /3:16: expected '\.', found 'abort'/u);
  assert.throws(() => lower(`${cap}impl zero() = Fail abort i64 { fn fail(code: i64): ! = abort 0; }\n`), /abort is written only in a fn! fn of an impl that may abort; fn fail is written fn, not fn!/u);
});

// The clause of a fn method for an fn! operation is fn, so its type says it returns, and a fn! method for a fn operation is refused.
const failing = "import core\ncap Fail { fn! fail(code: i64): i64; }\nfn use{Fail}(): i64 = Fail.fail(8)\n";
const halving = `${failing}impl half() = Fail { fn fail(code: i64): i64 = code / 2; }\n`;
const halved = 4n;
const incremented = 9n;
// How the clauses of Fail.fail are marked in the LMIR the module lowers to, before the optimizer.
const failClauses = (source: string): readonly string[] => [...linked(source).matchAll(/`fail`: (?<marked>fn!?) (?:\{[^}]*\} )?\(\w+:/gu)].map(({ groups }: { readonly groups?: Readonly<Record<string, string>> }) => groups?.marked ?? "");
await test("a fn method implements an fn! operation, and its clause is fn", async () => {
  assert.equal(await run(`${halving}fn main(): i64 = { with Fail = half(); use() }\n`), halved);
  assert.equal(await run(`${failing}fn main(): i64 = { with Fail { fn fail(code: i64): i64 = code + 1; }; use() }\n`), incremented);
  assert.deepEqual(failClauses(`${halving}fn f(): i64 = { with Fail = half(); use() }\n`), ["fn"]);
  assert.deepEqual(failClauses(`${failing}fn f(): i64 = { with Fail { fn fail(code: i64): i64 = code; }; use() }\n`), ["fn"]);
  assert.deepEqual(failClauses(`${failing}fn f(): i64 = match { with Fail { fn! fail(code: i64): i64 = abort code; }; use() } { v => v }\n`), ["fn!"]);
  assert.throws(() => lower("import core\ncap Ask { fn ask(): i64; }\nimpl one() = Ask { fn! ask(): i64 = 1; }\n"), /fn ask is written fn, as its operation is/u);
});

await test("a closure that holds an aborting with's handler does not leave the with's block", () => {
  assert.throws(() => lower(`${fail}fn risky{Fail}(x: i64): i64 = { Fail.fail(x); x }\nfn id(y: i64): i64 = y\nfn leak(): box fn(i64) -> i64 = { with Fail abort box fn(i64) -> i64 { fn! fail(code: i64): ! = abort id; }; fn(y: i64): i64 = risky(y) }\n`), /the with's block returns a value that holds \{Fail\}, which the with meets only in its block/u);
});

await test("the fn of an impl for an operation that is not fn! allocates only where a with meets AllocError", async () => {
  const make = "import core\ncap Make { fn make(self: Self): Bytes; }\n";
  assert.throws(() => lower(`${make}impl i64: Make { fn make(self: i64): Bytes = Bytes.with_capacity(4); }\n`), /fn make may abort through \{AllocError\}, but operation make is not fn!; a with in it meets AllocError without aborting: with AllocError = core\.trap_on_oom\(\);/u);
  // Make pushes one byte into the Bytes it allocates.
  const pushed = 1;
  const trapping = `${make}impl i64: Make { fn make(self: i64): Bytes = { with AllocError = core.trap_on_oom(); let mut b = Bytes.with_capacity(4); b.push(1); b }; }\n`;
  assert.equal(await run(`${trapping}fn main(): usize = Make.make(1i64).len()\n`), pushed);
});

// Disk.size, an operation without Self, is visible where measure calls t.size(); UFCS once crashed on such caps.
await test("an impl's effects are its requirements, which the caller fills where lookup chooses the impl", async () => {
  const source = `cap Disk { fn size(): i32; }
struct File { id: i32 }
cap Sized { fn size(self: Self): i32; }
impl{Disk} File: Sized { fn size(self: File): i32 = Disk.size() + self.id; }
fn measure[T: Sized](t: T): i32 = t.size()
impl forty() = Disk { fn size(): i32 = 40; }
fn read{Disk}(): i32 = measure(File { id: 2 })
fn main(): i32 = { with Disk = forty(); read() }
`;
  const expected = 42;
  assert.equal(await run(source), expected);
  assert.throws(() => toLtir(source.replace("fn read{Disk}()", "fn read()"), "lumo", { moduleName: "demo", core }), /requires unnamed effect \{Disk\}/u);
  assert.throws(() => lower("cap Disk { fn size(): i32; }\nstruct File { id: i32 }\nimpl{Disk} File { fn id(self: Self): i32 = self.id; }\n"), /only a cap impl requires caps/u);
});

// Inlining below puts its handler where main's Outer[i32] is, whose clause must take that one though it was written Outer[T].
await test("an impl whose bound a generic function's meets keeps it when the function is inlined at a type", async () => {
  const source = `cap Inner { fn inner(self: Self): i32; }
cap Outer { fn outer(self: Self): i32; }
impl i32: Outer { fn outer(self: i32): i32 = self + 1; }
impl[T: Outer] Option[T]: Inner { fn inner(self: Option[T]): i32 = match self { Option.some(x) => Outer.outer(x), _ => 0 }; }
fn below[T: Outer](a: T): i32 = Inner.inner(Option.some(a))
fn main(): Bool = below(1) == 2
`;
  assert.equal(await run(source), true);
});

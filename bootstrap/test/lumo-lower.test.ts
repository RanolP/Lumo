import type { Loc, Program } from "#src/syntax.ts";
import { linkLmir, queries } from "./linking.ts";
import assert from "node:assert/strict";
import { finishLmir } from "#src/finish.ts";
import { noAliases } from "#src/types/normalize.ts";
import { placed } from "#src/lumo/anchors.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { sameEffects } from "#src/effects/reference.ts";
import { test } from "node:test";

const core = await readCore();

// Core's Alloc and the types its operations name, which a module that builds heap cells links.
const allocDeclarations = "cap Alloc { `allocate`: fn (`size`: usize, `align`: usize) -> return _L4core6Option[Block], `resize`: fn (`block`: Block, `align`: usize, `size`: usize) -> return _L4core4Bool, `remap`: fn (`block`: Block, `align`: usize, `size`: usize) -> return _L4core6Option[Block], `free`: fn (`block`: Block, `align`: usize) -> return () }\n\ntype _L4core4Bool`Bool` = `core#Bool.false=false` | `core#Bool.true=true`\n\ntype _L4core6Option`Option`[_V0`T`] = `core#Option.none`[_V0] | (`core#Option.some`[_V0], _V0)\n\n";
// The implicit caps a function value performs over a program's integer set, sorted as linking sorts it: each arithmetic
// Cap per type, Trap, Compare per type, IntCast per ordered pair of distinct types, and Alloc.
const runtimeSetOver = (integers: readonly string[]): string => [
  ...["IntAdd", "IntSub", "IntMul", "IntDiv", "IntRem"].flatMap((cap) => integers.map((name) => `${cap}[${name}, ${name}, ${name}]`)),
  "Trap",
  ...integers.map((name) => `Compare[${name}]`),
  ...integers.flatMap((source) => integers.filter((target) => target !== source).map((target) => `IntCast[${source}, ${target}]`)),
  "Alloc",
].join(", ");
// An i32 program's integer set: the default integer and the u8 and usize core's own code names.
const runtimeSet = runtimeSetOver(["i32", "u8", "usize"]);
const additionDeclarations = "cap Trap { `trap`: fn () -> return ! }\n\ncap IntAdd[_V0`Self`, _V1`R`, _V2`O`] { `trapping_add`: fn {Trap} (`left`: _V0, `right`: _V1) -> return _V2 }\n\n";
// A function value may compare and widen integers too, so it also links IntCast, Compare and its Ordering.
const runtimeDeclarations = `${additionDeclarations}cap IntSub[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_sub\`: fn {Trap} (\`left\`: _V0, \`right\`: _V1) -> return _V2 }\n\ncap IntMul[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_mul\`: fn {Trap} (\`left\`: _V0, \`right\`: _V1) -> return _V2 }\n\ncap IntDiv[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_div\`: fn {Trap} (\`left\`: _V0, \`right\`: _V1) -> return _V2 }\n\ncap IntRem[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_rem\`: fn {Trap} (\`left\`: _V0, \`right\`: _V1) -> return _V2 }\n\ncap IntCast[_V0\`Self\`, _V1\`T\`] { \`cast\`: fn (\`value\`: _V0) -> return _V1, \`try_cast\`: fn (\`value\`: _V0) -> return _L4core6Option[_V1] }\n\ncap Compare[_V0\`Self\`] { \`compare\`: fn (\`left\`: _V0, \`right\`: _V0) -> return _L4core8Ordering }\n\n${allocDeclarations}type _L4core8Ordering\`Ordering\` = \`core#Ordering.less=-1\` | \`core#Ordering.equal=0\` | \`core#Ordering.greater=1\`\n\n`;
const boxedEnum = "enum T { .mk(box fn () -> ()) }";
const lower = (source: string, moduleName = "m"): Program => {
  const program = linkLmir([{ name: moduleName, package: moduleName, source }, { name: "core", package: "core", source: core }], moduleName);
  assert.doesNotThrow(() => finishLmir(program, queries));
  return program;
};

await test("Lumo lowering: id preserves precisely its boxed enum capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn id(v: T): T = { v }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id` (v: _L1m1T): return _L1m1T at {v} :=\n  return { v }\n");
});

await test("Lumo lowering: Option variant tags include the module and enum", () => {
  assert.equal(print(lower("enum T { .unit } enum Option { .some(T), .none }")), "type _L1m1T`T` = `m#T.unit~0`\n\ntype _L1m6Option`Option` = (`m#Option.some`, _L1m1T) | `m#Option.none`\n");
});

await test("Lumo lowering: shadowed lets keep separate names and the outer initializer", () => {
  assert.equal(print(lower("fn shadow() = { let x = (); let x = x; x }")), "fn _L1m6shadow`shadow` (): return () :=\n  let x = return { () } in let x$ = return { x } in return { x$ }\n");
});

await test("Lumo lowering: unused boxed parameters do not widen the return capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn first(a: T, b: T): T = { let x = a; x }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m5first`first` (a: _L1m1T, b: _L1m1T): return _L1m1T at {a} :=\n  let x = return { a } in return { x }\n");
});

await test("Lumo lowering: enum construction thunks a closure and calls id with a value", () => {
  const program = lower(`${boxedEnum} fn id(v: T): T = v fn main(): T = id(T.mk(fn () = ()))`);
  assert.match(print(program), /fn _L1m4main`main` \(\): return _L1m1T :=\n {2}_L1m2id\(\{ \(`m#T.mk`, thunk \{ fn \(\): return \(\) := return \{ \(\) \} \}\) \}\)/u);
});

await test("Lumo lowering: a wrapper call propagates only the callee result dependencies", () => {
  const program = lower(`${boxedEnum} fn first(a: T, b: T): T = a fn wrapper(a: T, b: T): T = first(a, b)`);
  assert.match(print(program), /fn _L1m7wrapper`wrapper` \(a: _L1m1T, b: _L1m1T\): return _L1m1T at \{a\}/u);
});

await test("Lumo lowering: declarations, parameters and expressions retain source locations", () => {
  const source = `${boxedEnum}\nfn id(v: T): T = v`;
  const [type, fn] = lower(source).declarations;
  // LMIR locs name their module and declaration; placed, they count lines from the module's first line.
  const at = (loc: Readonly<Loc>): Loc => placed(loc, "m", new Map([["m", source]])).loc;
  assert.match(type.loc.anchor ?? "", /^m \S+$/u);
  assert.deepEqual(at(type.loc), { line: 1, column: 1 });
  assert.deepEqual(at(fn.loc), { line: 2, column: 1 });
  assert.equal(fn.kind, "functionDeclaration");
  assert.deepEqual(at(fn.parameters[0].loc), { line: 2, column: 7 });
  assert.deepEqual(at(fn.body.loc), { line: 2, column: 18 });
});

await test("Lumo lowering: closures with box-containing results fail at the closure", () => {
  assert.throws(() => lower(`${boxedEnum}\nfn mk(t: T): box fn () -> T = fn (): T = t`), {
    message: "2:31: closures with box-containing parameters or results are not yet supported",
  });
});

await test("Lumo lowering: closures with box-containing parameters fail at the closure", () => {
  assert.throws(() => lower(`${boxedEnum}\nfn mk(): box fn (T) -> () = fn (t: T) = ()`), {
    message: "2:29: closures with box-containing parameters or results are not yet supported",
  });
});

await test("Lumo lowering: generic calls retain captures in the matching type argument", () => {
  assert.equal(print(lower(`${boxedEnum} fn id[A](v: A): A = v fn w(a: T, b: T): T = id(a)`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id`[_V0`A`] (v: _V0): return _V0 :=\n  return { v }\n\nfn _L1m1w`w` (a: _L1m1T, b: _L1m1T): return _L1m1T at {a} :=\n  _L1m2id[_L1m1T at {a}]({ a })\n");
});

await test("Lumo lowering: a result capture names the parameter, never an enum of the same spelling", () => {
  assert.equal(print(lower("enum c { .mk(box fn () -> ()) } fn id(v: c): c = v")), "type _L1m1c`c` = (`m#c.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id` (v: _L1m1c): return _L1m1c at {v} :=\n  return { v }\n");
});

await test("Lumo lowering: a closure retains its enclosing type parameter and free value", () => {
  assert.equal(print(lower("fn f[c](v: c): box fn () -> c = fn (): c = v")), `${allocDeclarations}fn _L1m1f\`f\`[_V0\`c\`] {Alloc} (v: _V0): return thunk fn () -> return _V0 at {Alloc} :=\n  return { thunk { fn (): return _V0 := return { v } } }\n`);
});

// Building a cell requires the implicit Alloc, which the source never writes, and the value captures it.
await test("Lumo lowering: a function that builds a recursive list requires Alloc and returns the list at {Alloc}", () => {
  const program = lower("enum List { .nil, .cons((), List) } fn one(): List = List.cons((), List.nil)");
  const signature = "fn _L1m3one`one` {Alloc} (): return _L1m4List at {Alloc} :=";
  assert.ok(print(program).includes(`${signature}\n  return { { roll { (\`m#List.cons\`, (), { roll { \`m#List.nil\` } } : _L1m4List at {Alloc}) } } : _L1m4List at {Alloc} }\n`));
  assert.ok(print(finishLmir(program, queries)).includes(signature));
});

await test("Lumo lowering: a closure that holds nothing builds no cell and requires no Alloc", () => {
  assert.equal(print(lower("fn f(): box fn (i32) -> i32 = fn (x: i32): i32 = x")), "fn _L1m1f`f` (): return thunk fn (i32) -> return i32 :=\n  return { thunk { fn (x: i32): return i32 := return { x } } }\n");
});

await test("Lumo lowering: register thunks a callback and forces the boxed callee", () => {
  assert.equal(print(lower("fn register(cb: box fn () -> ()) = cb() fn callback() = () fn main() = register(callback)")), "fn _L1m8register`register` (cb: thunk fn () -> return ()): return () :=\n  { force { cb } }()\n\nfn _L1m8callback`callback` (): return () :=\n  return { () }\n\nfn _L1m4main`main` (): return () :=\n  _L1m8register({ thunk { force { _L1m8callback } } })\n");
});

await test("Lumo lowering: apply passes an unboxed global callback and calls it directly", () => {
  assert.equal(print(lower("fn apply(xs: (), cb: fn (()) -> ()) = cb(xs) fn double(x: ()) = x fn main() = apply((), double)")), `${runtimeDeclarations}fn _L1m5apply\`apply\` {${runtimeSet}} (xs: (), cb: fn {${runtimeSet}} (()) -> return ()): return () :=\n  cb({ xs })\n\nfn _L1m6double\`double\` (x: ()): return () :=\n  return { x }\n\nfn _L1m4main\`main\` {${runtimeSet}} (): return () :=\n  _L1m5apply({ () }, { _L1m6double })\n`);
});

await test("Lumo lowering: nested calls sequence with a fresh temporary", () => {
  assert.equal(print(lower("fn g(x: ()) = x fn f(x: ()) = x fn nested(t: ()) = f(g(t))")), "fn _L1m1g`g` (x: ()): return () :=\n  return { x }\n\nfn _L1m1f`f` (x: ()): return () :=\n  return { x }\n\nfn _L1m6nested`nested` (t: ()): return () :=\n  let t$ = _L1m1g({ t }) in _L1m1f({ t$ })\n");
});

await test("Lumo lowering: match nests variant patterns and drops wildcard and remaining fields", () => {
  assert.equal(print(lower("enum Inner { .item(()) } enum Outer { .wrap { nested: Inner, ignored: (), remaining: () } } fn take(v: Outer) = match v { Outer.wrap { nested: Inner.item(x), ignored: _, .. } => x }")), "type _L1m5Inner`Inner` = (`m#Inner.item`, ())\n\ntype _L1m5Outer`Outer` = (`m#Outer.wrap`, `nested`: _L1m5Inner, `ignored`: (), `remaining`: ())\n\nfn _L1m4take`take` (v: _L1m5Outer): return () :=\n  { v } match { case (`m#Outer.wrap`, (`m#Inner.item`, x), _$, _$$) => return { x } }\n");
});

await test("Lumo lowering: recursive List uses mu types roll construction and unroll matching", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn cons[T](x: T, xs: List[T]): List[T] = List.cons(x, xs) fn visit[T](xs: List[T]) = match xs { List.nil => (), List.cons(_, ..) => () }")), `${allocDeclarations}type _L1m4List\`List\`[_V0\`T\`] = mu l. \`m#List.nil\`[_V0] | (\`m#List.cons\`[_V0], _V0, l)\n\nfn _L1m4cons\`cons\`[_V0\`T\`] {Alloc} (x: _V0, xs: _L1m4List[_V0]): return _L1m4List[_V0] at {xs, Alloc} :=\n  return { { roll { (\`m#List.cons\`, x, xs) } } : _L1m4List[_V0] at {xs, Alloc} }\n\nfn _L1m5visit\`visit\`[_V0\`T\`] (xs: _L1m4List[_V0]): return () :=\n  let raw = return { unroll { xs } } in { raw } match { case \`m#List.nil\` => return { () }, case (\`m#List.cons\`, _$, _$$) => return { () } }\n`);
});

await test("Lumo lowering: a value let initializer receives return", () => {
  assert.equal(print(lower("fn bind(x: ()) = { let y = x; y }")), "fn _L1m4bind`bind` (x: ()): return () :=\n  let y = return { x } in return { y }\n");
});

await test("Lumo lowering: nested union patterns dispatch on the inner enum", () => {
  assert.equal(print(lower("enum Bit { .on, .off } enum Wrap { .wrap(Bit) } fn choose(v: Wrap) = match v { Wrap.wrap(Bit.on) => (), Wrap.wrap(Bit.off) => () }")), "type _L1m3Bit`Bit` = `m#Bit.on~0` | `m#Bit.off~1`\n\ntype _L1m4Wrap`Wrap` = (`m#Wrap.wrap`, _L1m3Bit)\n\nfn _L1m6choose`choose` (v: _L1m4Wrap): return () :=\n  { v } match { case (`m#Wrap.wrap`, p) => { p } match { case `m#Bit.on~0` => return { () }, case `m#Bit.off~1` => return { () } } }\n");
});

await test("Lumo lowering: a constructed match subject is named before matching", () => {
  assert.equal(print(lower("enum Token { .token } fn consume() = match Token.token { x => () }")), "type _L1m5Token`Token` = `m#Token.token~0`\n\nfn _L1m7consume`consume` (): return () :=\n  let t = return { `m#Token.token~0` } in { t } match { case x => return { () } }\n");
});

await test("Lumo lowering: boxed callbacks pass unchanged to computation parameters", () => {
  assert.equal(print(lower("fn apply(cb: fn () -> ()) = cb() fn forward(cb: box fn () -> ()) = apply(cb)")), `${runtimeDeclarations}fn _L1m5apply\`apply\` {${runtimeSet}} (cb: fn {${runtimeSet}} () -> return ()): return () :=\n  cb()\n\nfn _L1m7forward\`forward\` {${runtimeSet}} (cb: thunk fn () -> return ()): return () :=\n  _L1m5apply({ cb })\n`);
});

await test("Lumo lowering: mutual enums nest mu and accept separately constructed fields", () => {
  assert.equal(print(lower("enum A { .end, .a(B) } enum B { .b(A) } fn wrap(b: B): A = A.a(b) fn back(a: A): B = B.b(a)")), `${allocDeclarations}type _L1m1A\`A\` = mu l. \`m#A.end\` | (\`m#A.a\`, mu l1. (\`m#B.b\`, l))\n\ntype _L1m1B\`B\` = mu l. (\`m#B.b\`, _L1m1A)\n\nfn _L1m4wrap\`wrap\` {Alloc} (b: _L1m1B): return _L1m1A at {b, Alloc} :=\n  return { { roll { (\`m#A.a\`, b) } } : _L1m1A at {b, Alloc} }\n\nfn _L1m4back\`back\` {Alloc} (a: _L1m1A): return _L1m1B at {a, Alloc} :=\n  return { { roll { (\`m#B.b\`, a) } } : _L1m1B at {a, Alloc} }\n`);
});

await test("Lumo lowering: blocks and matches sequence in value argument slots", () => {
  assert.equal(print(lower("enum Token { .token } fn f(x: ()) = x fn use(v: Token) = f({ let x = (); match v { Token.token => x } })")), "type _L1m5Token`Token` = `m#Token.token~0`\n\nfn _L1m1f`f` (x: ()): return () :=\n  return { x }\n\nfn _L1m3use`use` (v: _L1m5Token): return () :=\n  let t = let x = return { () } in { v } match { case `m#Token.token~0` => return { x } } in _L1m1f({ t })\n");
});

await test("Lumo lowering: integer addition calls core's Add impl, which it and its callers require IntAdd and Trap for", () => {
  const printed = print(lower("fn add1(a: i32): i32 = a + 1 fn main(): i32 = add1(41)"));
  assert.match(printed, /^fn _L4core\d+_I\d+_add`_I\d+_add` \{IntAdd\[i32, i32, i32\], Trap\} \(.*\n {2}perform IntAdd\[i32, i32, i32\]`trapping_add`/mu);
  // The unnamed impl that meets Add[i32] is known, so the call goes to its fn without building a handler.
  assert.match(printed, /^fn _L1m4add1`add1` \{IntAdd\[i32, i32, i32\], Trap\} .*\n {2}_L4core\d+_I\d+_add\(\{ a \}, \{ \{ `1` \} : i32 \}\)$/mu);
  assert.match(printed, /^fn _L1m4main`main` \{IntAdd\[i32, i32, i32\], Trap\}/mu);
});

await test("Lumo lowering: named construction preserves source evaluation order and positional layout", () => {
  assert.equal(print(lower("enum Pair { .pair { left: (), right: () } } fn left() = () fn right() = () fn make(): Pair = Pair.pair { right: right(), left: left() }")), "type _L1m4Pair`Pair` = (`m#Pair.pair`, `left`: (), `right`: ())\n\nfn _L1m4left`left` (): return () :=\n  return { () }\n\nfn _L1m5right`right` (): return () :=\n  return { () }\n\nfn _L1m4make`make` (): return _L1m4Pair :=\n  let t = _L1m5right() in let t$ = _L1m4left() in return { (`m#Pair.pair`, t$, t) }\n");
});

await test("Lumo lowering: a recursive variable pattern returns the original rolled value", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn id[T](xs: List[T]): List[T] = match xs { whole => whole }")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil`[_V0] | (`m#List.cons`[_V0], _V0, l)\n\nfn _L1m2id`id`[_V0`T`] (xs: _L1m4List[_V0]): return _L1m4List[_V0] at {xs} :=\n  let raw = return { unroll { xs } } in { raw } match { case whole => return { xs } }\n");
});

await test("Lumo lowering: recursive binders avoid parameter and enum names", () => {
  assert.equal(print(lower("enum l { .unit } enum List[l] { .nil, .cons(l, List[l]) }")), "type _L1m1l`l` = `m#l.unit~0`\n\ntype _L1m4List`List`[_V0`l`] = mu l1. `m#List.nil`[_V0] | (`m#List.cons`[_V0], _V0, l1)\n");
});

await test("Lumo lowering: nested recursive patterns unroll each inspected list", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn nested(xs: List[()]) = match xs { List.nil => (), List.cons(x, List.nil) => x, List.cons(_, List.cons(_, ..)) => () }")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil`[_V0] | (`m#List.cons`[_V0], _V0, l)\n\nfn _L1m6nested`nested` (xs: _L1m4List[()]): return () :=\n  let raw = return { unroll { xs } } in { raw } match { case `m#List.nil` => return { () }, case (`m#List.cons`, p, p$) => let raw$ = return { unroll { p$ } } in { raw$ } match { case `m#List.nil` => return { p }, case (`m#List.cons`, p$$, p$$$) => return { () } } }\n");
});

await test("Lumo lowering: boxed let and function result slots thunk global computations", () => {
  assert.equal(print(lower("fn callback() = () fn save(): box fn () -> () = callback fn invoke() = { let cb: box fn () -> () = callback; cb() }")), "fn _L1m8callback`callback` (): return () :=\n  return { () }\n\nfn _L1m4save`save` (): return thunk fn () -> return () :=\n  return { thunk { force { _L1m8callback } } }\n\nfn _L1m6invoke`invoke` (): return () :=\n  let cb = return { thunk { force { _L1m8callback } } } in { force { cb } }()\n");
});

await test("Lumo lowering: fieldless recursive construction is rolled with a type assertion", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn empty(): List[()] = List.nil")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil`[_V0] | (`m#List.cons`[_V0], _V0, l)\n\nfn _L1m5empty`empty` (): return _L1m4List[()] :=\n  return { { roll { `m#List.nil` } } : _L1m4List[()] }\n");
});

await test("Lumo lowering: recursive match reconstruction retains boxed field captures", () => {
  assert.equal(print(lower("enum List { .nil, .cons(box fn () -> (), List) } fn rebuild(xs: List): List = match xs { List.nil => List.nil, List.cons(cb, tail) => List.cons(cb, tail) }")), `${allocDeclarations}type _L1m4List\`List\` = mu l. \`m#List.nil\` | (\`m#List.cons\`, thunk fn () -> return (), l)\n\nfn _L1m7rebuild\`rebuild\` {Alloc} (xs: _L1m4List): return _L1m4List at {xs, Alloc} :=\n  let raw = return { unroll { xs } } in { raw } match { case \`m#List.nil\` => return { { roll { \`m#List.nil\` } } : _L1m4List at {xs, Alloc} }, case (\`m#List.cons\`, cb, tail) => return { { roll { (\`m#List.cons\`, cb, tail) } } : _L1m4List at {xs, Alloc} } }\n`);
});


await test("Lumo lowering: a wildcard match binds a consumable fresh name", () => {
  assert.equal(print(lower("enum Bit { .on, .off } fn f(v: Bit) = match v { _ => () }")), "type _L1m3Bit`Bit` = `m#Bit.on~0` | `m#Bit.off~1`\n\nfn _L1m1f`f` (v: _L1m3Bit): return () :=\n  { v } match { case _$ => return { () } }\n");
});

// A recursive field is a cell its parent holds, so it is local wherever the parent is.
await test("Lumo lowering: extracting a recursive field keeps its parent's captures", () => {
  assert.equal(print(lower(`${boxedEnum} enum Nat { .z, .s(Nat) } enum Pair { .pair(T, Nat) } fn f(p: Pair): Nat = match p { Pair.pair(_, n) => n }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\ntype _L1m3Nat`Nat` = mu l. `m#Nat.z` | (`m#Nat.s`, l)\n\ntype _L1m4Pair`Pair` = (`m#Pair.pair`, _L1m1T, _L1m3Nat)\n\nfn _L1m1f`f` (p: _L1m4Pair): return _L1m3Nat at {p} :=\n  { p } match { case (`m#Pair.pair`, _$, n) => return { n } }\n");
});

await test("Lumo lowering: nested recursive construction inherits its slot captures", () => {
  assert.equal(print(lower(`${boxedEnum} enum L { .nil, .cons(T, L) } fn f(t: T): L = L.cons(t, L.nil)`)), `${allocDeclarations}type _L1m1T\`T\` = (\`m#T.mk\`, thunk fn () -> return ())\n\ntype _L1m1L\`L\` = mu l. \`m#L.nil\` | (\`m#L.cons\`, _L1m1T, l)\n\nfn _L1m1f\`f\` {Alloc} (t: _L1m1T): return _L1m1L at {t, Alloc} :=\n  return { { roll { (\`m#L.cons\`, t, { roll { \`m#L.nil\` } } : _L1m1L at {t, Alloc}) } } : _L1m1L at {t, Alloc} }\n`);
});

// A recursive variant captures what each field holds and its Alloc; each field widens to that set.
await test("Lumo lowering: recursive construction captures the union of its fields' capture sets", () => {
  assert.match(print(lower(`${boxedEnum} enum L { .nil, .cons(T, L) } fn f(t: T, xs: L): L = L.cons(t, xs)`)), /fn _L1m1f`f` \{Alloc\} \(t: _L1m1T, xs: _L1m1L\): return _L1m1L at \{t, xs, Alloc\} :=\n {2}return \{ \{ roll \{ \(`m#L\.cons`, t, xs\) \} \} : _L1m1L at \{t, xs, Alloc\} \}/u);
});

await test("Lumo lowering: computation parameters require each arithmetic cap, Trap, Compare and IntCast over the integer set, and Alloc", () => {
  const program = lower("fn apply(f: fn (i32) -> i32, x: i32): i32 = f(x)");
  assert.ok(print(program).includes(`fn _L1m5apply\`apply\` {${runtimeSet}}`));
  const apply = program.declarations.find((declaration) => declaration.kind === "functionDeclaration");
  assert.equal(apply?.kind, "functionDeclaration");
  // Five arithmetic caps and a Compare for each of three integer types, six IntCasts, Trap and Alloc.
  const expectedEffects = 26;
  assert.equal(apply.effects.length, expectedEffects);
  const parameter = apply.parameters[0].type;
  assert.equal(parameter.kind, "function");
  assert.ok(sameEffects(noAliases, parameter.effects, apply.effects));
});

await test("Lumo lowering: recursive callers reach the integer effect fixpoint without widening unrelated functions", () => {
  const program = lower("fn first(x: i32): i32 = second(x) fn second(x: i32): i32 = { let y = x + 1; first(y) } fn pure(): i32 = 0");
  const functions = program.declarations.filter((declaration) => declaration.kind === "functionDeclaration");
  const first = functions.find((fn) => fn.name === "_L1m5first");
  const second = functions.find((fn) => fn.name === "_L1m6second");
  assert.ok(sameEffects(noAliases, first?.effects ?? [], second?.effects ?? []));
  assert.match(print(program), /fn _L1m5first`first` \{IntAdd\[i32, i32, i32\], Trap\}/u);
  assert.deepEqual(functions.find((fn) => fn.name === "_L1m4pure")?.effects, []);
});

await test("Lumo lowering: size integers stay abstract in LTIR with their own Add instance", () => {
  const program = lower("fn add(x: usize): usize = x + 1 fn apply(f: fn (isize) -> isize, x: isize): isize = f(x)");
  const printed = print(program);
  assert.match(printed, /fn _L1m3add`add` \{IntAdd\[usize, usize, usize\], Trap\} \(x: usize\): return usize/u);
  assert.ok(printed.includes(`fn _L1m5apply\`apply\` {${runtimeSetOver(["i32", "isize", "u8", "usize"])}}`));
  assert.match(printed, /f: fn \{[^}]+\} \(isize\) -> return isize/u);
});

await test("Lumo lowering: an unused computation parameter still declares its type's runtime capabilities", () => {
  const program = lower("fn ignore(f: fn (i32) -> i32) = ()");
  assert.ok(print(program).startsWith(runtimeDeclarations));
  const ignored = program.declarations.find((declaration) => declaration.kind === "functionDeclaration");
  assert.deepEqual(ignored?.effects, []);
});

await test("Lumo lowering: aliases expand and tuple positions and lets use tuple matches", () => {
  const program = lower("type One[A] = (A,) fn one(x: i64): One[i64] = (x,) fn first(x: One[i64]): i64 = { let (a,) = x; (a,).0 } fn unit() = ()");
  const text = print(program);
  assert.doesNotMatch(text, /type _L1m3One|_L1m3One\[/u);
  assert.match(text, /fn _L1m3one`one` \(x: i64\): return \(i64\)/u);
  assert.match(text, /match \{ case \(/u);
  assert.match(text, /fn _L1m4unit`unit` \(\): return \(\) :=\n {2}return \{ \(\) \}/u);
});

await test("Lumo lowering: discriminants follow Rust's numbering and end their variants' tags", () => {
  assert.match(print(lower("enum S { .a = -1, .b, .c = 5, .d } fn f(s: S): S = s")), /^type _L1m1S`S` = `m#S\.a=-1` \| `m#S\.b=0` \| `m#S\.c=5` \| `m#S\.d=6`$/mu);
  assert.match(print(lower("enum S { .a, .b } fn f(s: S): S = s")), /^type _L1m1S`S` = `m#S\.a~0` \| `m#S\.b~1`$/mu);
  assert.throws(() => lower("enum S { .a(i32) = 1, .b }"), /only an enum whose variants have no fields takes discriminants/u);
  assert.throws(() => lower("enum S { .a = 1, .b = 0, .c }"), /discriminant 1 is already a's/u);
  assert.throws(() => lower("enum S { .a = 2147483648 }"), /discriminant 2147483648 does not fit i32/u);
  assert.throws(() => lower("enum S { .a = 1u8 }"), /expected an integer without a suffix/u);
});

await test("Lumo lowering: false, true and strings are discriminants that every variant writes", () => {
  assert.match(print(lower("enum S { .off = false, .on = true } fn f(s: S): S = s")), /^type _L1m1S`S` = `m#S\.off=false` \| `m#S\.on=true`$/mu);
  assert.match(print(lower(String.raw`enum S { .a = "red", .b = "a\tb=1" } fn f(s: S): S = s`)), /^type _L1m1S`S` = `m#S\.a="red"` \| `m#S\.b="a\\tb=1"`$/mu);
  assert.throws(() => lower("enum S { .a = true, .b }"), /every variant of an enum whose discriminants are booleans writes one/u);
  assert.throws(() => lower("enum S { .a, .b = \"b\" }"), /every variant of an enum whose discriminants are strings writes one/u);
  assert.throws(() => lower("enum S { .a = 1, .b = true }"), /all of one kind, not integers and booleans/u);
  assert.throws(() => lower("enum S { .a = \"a\", .b = \"a\" }"), /discriminant "a" is already a's/u);
  assert.throws(() => lower("enum S { .a(i32) = true }"), /only an enum whose variants have no fields takes discriminants/u);
  assert.throws(() => lower("enum S { .a = yes }"), /expected an integer, a string, false or true/u);
  assert.throws(() => lower("enum S { .a = \"#(1)\" }"), /interpolation is not allowed in a discriminant/u);
});

await test("Lumo lowering: a named variant's tuple keeps its field names", () => {
  const text = print(lower("struct P { x: i32, y: i32 } enum E { .pair(i32, i32), .rect { w: i32 } } fn f(p: P, e: E): P = p"));
  assert.match(text, /^type _L1m1P`P` = \(`m#P\.P`, `x`: i32, `y`: i32\)$/mu);
  assert.match(text, /^type _L1m1E`E` = \(`m#E\.pair`, i32, i32\) \| \(`m#E\.rect`, `w`: i32\)$/mu);
});

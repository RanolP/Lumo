import type { Program } from "#src/syntax.ts";
import assert from "node:assert/strict";
import { effectKey } from "#src/types/equivalence.ts";
import { finishLmir } from "#src/finish.ts";
import { linkLmir } from "#src/link.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();

// Core's Alloc and the types its operations name, which a module that builds heap cells links.
const allocDeclarations = "cap Alloc { `allocate`: fn (usize, usize) -> return _L4core6Option[Block], `resize`: fn (Block, usize, usize) -> return _L4core4Bool, `remap`: fn (Block, usize, usize) -> return _L4core6Option[Block] }\n\ntype _L4core4Bool`Bool` = `core#Bool.false` | `core#Bool.true`\n\ntype _L4core6Option`Option`[_V0`T`] = `core#Option.none` | (`core#Option.some`, _V0)\n\n";
const runtimeSet = "IntAdd[u8, u8, u8], IntAdd[u16, u16, u16], IntAdd[u32, u32, u32], IntAdd[u64, u64, u64], IntAdd[usize, usize, usize], IntAdd[i8, i8, i8], IntAdd[i16, i16, i16], IntAdd[i32, i32, i32], IntAdd[i64, i64, i64], IntAdd[isize, isize, isize], IntSub[u8, u8, u8], IntSub[u16, u16, u16], IntSub[u32, u32, u32], IntSub[u64, u64, u64], IntSub[usize, usize, usize], IntSub[i8, i8, i8], IntSub[i16, i16, i16], IntSub[i32, i32, i32], IntSub[i64, i64, i64], IntSub[isize, isize, isize], IntMul[u8, u8, u8], IntMul[u16, u16, u16], IntMul[u32, u32, u32], IntMul[u64, u64, u64], IntMul[usize, usize, usize], IntMul[i8, i8, i8], IntMul[i16, i16, i16], IntMul[i32, i32, i32], IntMul[i64, i64, i64], IntMul[isize, isize, isize], IntDiv[u8, u8, u8], IntDiv[u16, u16, u16], IntDiv[u32, u32, u32], IntDiv[u64, u64, u64], IntDiv[usize, usize, usize], IntDiv[i8, i8, i8], IntDiv[i16, i16, i16], IntDiv[i32, i32, i32], IntDiv[i64, i64, i64], IntDiv[isize, isize, isize], IntRem[u8, u8, u8], IntRem[u16, u16, u16], IntRem[u32, u32, u32], IntRem[u64, u64, u64], IntRem[usize, usize, usize], IntRem[i8, i8, i8], IntRem[i16, i16, i16], IntRem[i32, i32, i32], IntRem[i64, i64, i64], IntRem[isize, isize, isize], Trap, Compare[u8], Compare[u16], Compare[u32], Compare[u64], Compare[usize], Compare[i8], Compare[i16], Compare[i32], Compare[i64], Compare[isize], IntCast[u8, u16], IntCast[u8, u32], IntCast[u8, u64], IntCast[u8, i8], IntCast[u8, i16], IntCast[u8, i32], IntCast[u8, i64], IntCast[u8, usize], IntCast[u8, isize], IntCast[u16, u8], IntCast[u16, u32], IntCast[u16, u64], IntCast[u16, i8], IntCast[u16, i16], IntCast[u16, i32], IntCast[u16, i64], IntCast[u16, usize], IntCast[u16, isize], IntCast[u32, u8], IntCast[u32, u16], IntCast[u32, u64], IntCast[u32, i8], IntCast[u32, i16], IntCast[u32, i32], IntCast[u32, i64], IntCast[u32, usize], IntCast[u32, isize], IntCast[u64, u8], IntCast[u64, u16], IntCast[u64, u32], IntCast[u64, i8], IntCast[u64, i16], IntCast[u64, i32], IntCast[u64, i64], IntCast[u64, usize], IntCast[u64, isize], IntCast[i8, u8], IntCast[i8, u16], IntCast[i8, u32], IntCast[i8, u64], IntCast[i8, i16], IntCast[i8, i32], IntCast[i8, i64], IntCast[i8, usize], IntCast[i8, isize], IntCast[i16, u8], IntCast[i16, u16], IntCast[i16, u32], IntCast[i16, u64], IntCast[i16, i8], IntCast[i16, i32], IntCast[i16, i64], IntCast[i16, usize], IntCast[i16, isize], IntCast[i32, u8], IntCast[i32, u16], IntCast[i32, u32], IntCast[i32, u64], IntCast[i32, i8], IntCast[i32, i16], IntCast[i32, i64], IntCast[i32, usize], IntCast[i32, isize], IntCast[i64, u8], IntCast[i64, u16], IntCast[i64, u32], IntCast[i64, u64], IntCast[i64, i8], IntCast[i64, i16], IntCast[i64, i32], IntCast[i64, usize], IntCast[i64, isize], IntCast[usize, u8], IntCast[usize, u16], IntCast[usize, u32], IntCast[usize, u64], IntCast[usize, i8], IntCast[usize, i16], IntCast[usize, i32], IntCast[usize, i64], IntCast[usize, isize], IntCast[isize, u8], IntCast[isize, u16], IntCast[isize, u32], IntCast[isize, u64], IntCast[isize, i8], IntCast[isize, i16], IntCast[isize, i32], IntCast[isize, i64], IntCast[isize, usize], Alloc";
const additionDeclarations = "cap Trap { `trap`: fn () -> return ! }\n\ncap IntAdd[_V0`Self`, _V1`R`, _V2`O`] { `trapping_add`: fn {Trap} (_V0, _V1) -> return _V2 }\n\n";
// A function value may compare and widen integers too, so it also links IntCast, Compare and its Ordering.
const runtimeDeclarations = `${additionDeclarations}cap IntSub[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_sub\`: fn {Trap} (_V0, _V1) -> return _V2 }\n\ncap IntMul[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_mul\`: fn {Trap} (_V0, _V1) -> return _V2 }\n\ncap IntDiv[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_div\`: fn {Trap} (_V0, _V1) -> return _V2 }\n\ncap IntRem[_V0\`Self\`, _V1\`R\`, _V2\`O\`] { \`trapping_rem\`: fn {Trap} (_V0, _V1) -> return _V2 }\n\ncap IntCast[_V0\`Self\`, _V1\`T\`] { \`cast\`: fn (_V0) -> return _V1, \`try_cast\`: fn (_V0) -> return _L4core6Option[_V1] }\n\ncap Compare[_V0\`Self\`] { \`compare\`: fn (_V0, _V0) -> return _L4core8Ordering }\n\n${allocDeclarations}type _L4core8Ordering\`Ordering\` = \`core#Ordering.less=-1\` | \`core#Ordering.equal=0\` | \`core#Ordering.greater=1\`\n\n`;
const boxedEnum = "enum T { .mk(box fn () -> ()) }";
const lower = (source: string, moduleName = "m"): Program => {
  const program = linkLmir([{ name: moduleName, source }, { name: "core", source: core }], moduleName);
  assert.doesNotThrow(() => finishLmir(program));
  return program;
};

await test("Lumo lowering: id preserves precisely its boxed enum capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn id(v: T): T = { v }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id`[_C0`c`: capture] (v: _L1m1T at {_C0}): return _L1m1T at {_C0} :=\n  return { v }\n");
});

await test("Lumo lowering: Option variant tags include the module and enum", () => {
  assert.equal(print(lower("enum T { .unit } enum Option { .some(T), .none }")), "type _L1m1T`T` = `m#T.unit`\n\ntype _L1m6Option`Option` = (`m#Option.some`, _L1m1T) | `m#Option.none`\n");
});

await test("Lumo lowering: shadowed lets keep separate names and the outer initializer", () => {
  assert.equal(print(lower("fn shadow() = { let x = (); let x = x; x }")), "fn _L1m6shadow`shadow` (): return () :=\n  let x = return { () } in let x$ = return { x } in return { x$ }\n");
});

await test("Lumo lowering: unused boxed parameters do not widen the return capture", () => {
  assert.equal(print(lower(`${boxedEnum} fn first(a: T, b: T): T = { let x = a; x }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m5first`first`[_C0`c`: capture, _C1`c1`: capture] (a: _L1m1T at {_C0}, b: _L1m1T at {_C1}): return _L1m1T at {_C0} :=\n  let x = return { a } in return { x }\n");
});

await test("Lumo lowering: enum construction thunks a closure and calls id with a value", () => {
  const program = lower(`${boxedEnum} fn id(v: T): T = v fn main(): T = id(T.mk(fn () = ()))`);
  assert.match(print(program), /fn _L1m4main`main` \(\): return _L1m1T :=\n {2}_L1m2id\(\{ \(`m#T.mk`, thunk \{ fn \(\): return \(\) := return \{ \(\) \} \}\) \}\)/u);
});

await test("Lumo lowering: a wrapper call propagates only the callee result dependencies", () => {
  const program = lower(`${boxedEnum} fn first(a: T, b: T): T = a fn wrapper(a: T, b: T): T = first(a, b)`);
  assert.match(print(program), /fn _L1m7wrapper`wrapper`\[_C0`c`: capture, _C1`c1`: capture\] \(a: _L1m1T at \{_C0\}, b: _L1m1T at \{_C1\}\): return _L1m1T at \{_C0\}/u);
});

await test("Lumo lowering: declarations, parameters and expressions retain source locations", () => {
  const [type, fn] = lower(`${boxedEnum}\nfn id(v: T): T = v`).declarations;
  assert.deepEqual(type.loc, { line: 1, column: 1 });
  assert.deepEqual(fn.loc, { line: 2, column: 1 });
  assert.equal(fn.kind, "functionDeclaration");
  assert.deepEqual(fn.parameters[0].loc, { line: 2, column: 7 });
  assert.deepEqual(fn.body.loc, { line: 2, column: 18 });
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
  assert.equal(print(lower(`${boxedEnum} fn id[A](v: A): A = v fn w(a: T, b: T): T = id(a)`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id`[_V0`A`] (v: _V0): return _V0 :=\n  return { v }\n\nfn _L1m1w`w`[_C0`c`: capture, _C1`c1`: capture] (a: _L1m1T at {_C0}, b: _L1m1T at {_C1}): return _L1m1T at {_C0} :=\n  _L1m2id[_L1m1T at {_C0}]({ a })\n");
});

await test("Lumo lowering: fresh capture names avoid enum names", () => {
  assert.equal(print(lower("enum c { .mk(box fn () -> ()) } fn id(v: c): c = v")), "type _L1m1c`c` = (`m#c.mk`, thunk fn () -> return ())\n\nfn _L1m2id`id`[_C0`c`: capture] (v: _L1m1c at {_C0}): return _L1m1c at {_C0} :=\n  return { v }\n");
});

await test("Lumo lowering: a closure retains its enclosing type parameter and free value", () => {
  assert.equal(print(lower("fn f[c](v: c): box fn () -> c = fn (): c = v")), `${allocDeclarations}fn _L1m1f\`f\`[_V0\`c\`] {Alloc} (v: _V0): return thunk fn () -> return _V0 at {Alloc} :=\n  return { thunk { fn (): return _V0 := return { v } } }\n`);
});

// Building a cell requires the implicit Alloc, which the source never writes, and the value captures it.
await test("Lumo lowering: a function that builds a recursive list requires Alloc and returns the list at {Alloc}", () => {
  const program = lower("enum List { .nil, .cons((), List) } fn one(): List = List.cons((), List.nil)");
  const signature = "fn _L1m3one`one` {Alloc} (): return _L1m4List at {Alloc} :=";
  assert.ok(print(program).includes(`${signature}\n  return { { roll { (\`m#List.cons\`, (), { roll { \`m#List.nil\` } } : _L1m4List at {Alloc}) } } : _L1m4List at {Alloc} }\n`));
  assert.ok(print(finishLmir(program)).includes(signature));
});

await test("Lumo lowering: a closure that holds nothing builds no cell and requires no Alloc", () => {
  assert.equal(print(lower("fn f(): box fn (i32) -> i32 = fn (x: i32): i32 = x")), "fn _L1m1f`f` (): return thunk fn (i32) -> return i32 :=\n  return { thunk { fn (x: i32): return i32 := return { x } } }\n");
});

await test("Lumo lowering: register thunks a callback and forces the boxed callee", () => {
  assert.equal(print(lower("fn register(cb: box fn () -> ()) = cb() fn callback() = () fn main() = register(callback)")), "fn _L1m8register`register`[_C0`c`: capture] (cb: thunk fn () -> return () at {_C0}): return () :=\n  { force { cb } }()\n\nfn _L1m8callback`callback` (): return () :=\n  return { () }\n\nfn _L1m4main`main` (): return () :=\n  _L1m8register({ thunk { force { _L1m8callback } } })\n");
});

await test("Lumo lowering: apply passes an unboxed global callback and calls it directly", () => {
  assert.equal(print(lower("fn apply(xs: (), cb: fn (()) -> ()) = cb(xs) fn double(x: ()) = x fn main() = apply((), double)")), `${runtimeDeclarations}fn _L1m5apply\`apply\` {${runtimeSet}} (xs: (), cb: fn {${runtimeSet}} (()) -> return ()): return () :=\n  cb({ xs })\n\nfn _L1m6double\`double\` (x: ()): return () :=\n  return { x }\n\nfn _L1m4main\`main\` {${runtimeSet}} (): return () :=\n  _L1m5apply({ () }, { _L1m6double })\n`);
});

await test("Lumo lowering: nested calls sequence with a fresh temporary", () => {
  assert.equal(print(lower("fn g(x: ()) = x fn f(x: ()) = x fn nested(t: ()) = f(g(t))")), "fn _L1m1g`g` (x: ()): return () :=\n  return { x }\n\nfn _L1m1f`f` (x: ()): return () :=\n  return { x }\n\nfn _L1m6nested`nested` (t: ()): return () :=\n  let t$ = _L1m1g({ t }) in _L1m1f({ t$ })\n");
});

await test("Lumo lowering: match nests variant patterns and drops wildcard and remaining fields", () => {
  assert.equal(print(lower("enum Inner { .item(()) } enum Outer { .wrap { nested: Inner, ignored: (), remaining: () } } fn take(v: Outer) = match v { Outer.wrap { nested: Inner.item(x), ignored: _, .. } => x }")), "type _L1m5Inner`Inner` = (`m#Inner.item`, ())\n\ntype _L1m5Outer`Outer` = (`m#Outer.wrap`, _L1m5Inner, (), ())\n\nfn _L1m4take`take` (v: _L1m5Outer): return () :=\n  { v } match { case (`m#Outer.wrap`, (`m#Inner.item`, x), _$, _$$) => return { x } }\n");
});

await test("Lumo lowering: recursive List uses mu types roll construction and unroll matching", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn cons[T](x: T, xs: List[T]): List[T] = List.cons(x, xs) fn visit[T](xs: List[T]) = match xs { List.nil => (), List.cons(_, ..) => () }")), `${allocDeclarations}type _L1m4List\`List\`[_V0\`T\`] = mu l. \`m#List.nil\` | (\`m#List.cons\`, _V0, l)\n\nfn _L1m4cons\`cons\`[_V0\`T\`, _C0\`c\`: capture] {Alloc} (x: _V0, xs: _L1m4List[_V0] at {_C0}): return _L1m4List[_V0] at {_C0, Alloc} :=\n  return { { roll { (\`m#List.cons\`, x, xs) } } : _L1m4List[_V0] at {_C0, Alloc} }\n\nfn _L1m5visit\`visit\`[_V0\`T\`, _C0\`c\`: capture] (xs: _L1m4List[_V0] at {_C0}): return () :=\n  let raw = return { unroll { xs } } in { raw } match { case \`m#List.nil\` => return { () }, case (\`m#List.cons\`, _$, _$$) => return { () } }\n`);
});

await test("Lumo lowering: a value let initializer receives return", () => {
  assert.equal(print(lower("fn bind(x: ()) = { let y = x; y }")), "fn _L1m4bind`bind` (x: ()): return () :=\n  let y = return { x } in return { y }\n");
});

await test("Lumo lowering: nested union patterns dispatch on the inner enum", () => {
  assert.equal(print(lower("enum Bit { .on, .off } enum Wrap { .wrap(Bit) } fn choose(v: Wrap) = match v { Wrap.wrap(Bit.on) => (), Wrap.wrap(Bit.off) => () }")), "type _L1m3Bit`Bit` = `m#Bit.on` | `m#Bit.off`\n\ntype _L1m4Wrap`Wrap` = (`m#Wrap.wrap`, _L1m3Bit)\n\nfn _L1m6choose`choose` (v: _L1m4Wrap): return () :=\n  { v } match { case (`m#Wrap.wrap`, p) => { p } match { case `m#Bit.on` => return { () }, case `m#Bit.off` => return { () } } }\n");
});

await test("Lumo lowering: a constructed match subject is named before matching", () => {
  assert.equal(print(lower("enum Token { .token } fn consume() = match Token.token { x => () }")), "type _L1m5Token`Token` = `m#Token.token`\n\nfn _L1m7consume`consume` (): return () :=\n  let t = return { `m#Token.token` } in { t } match { case x => return { () } }\n");
});

await test("Lumo lowering: boxed callbacks pass unchanged to computation parameters", () => {
  assert.equal(print(lower("fn apply(cb: fn () -> ()) = cb() fn forward(cb: box fn () -> ()) = apply(cb)")), `${runtimeDeclarations}fn _L1m5apply\`apply\` {${runtimeSet}} (cb: fn {${runtimeSet}} () -> return ()): return () :=\n  cb()\n\nfn _L1m7forward\`forward\`[_C0\`c\`: capture] {${runtimeSet}} (cb: thunk fn () -> return () at {_C0}): return () :=\n  _L1m5apply({ cb })\n`);
});

await test("Lumo lowering: mutual enums nest mu and accept separately constructed fields", () => {
  assert.equal(print(lower("enum A { .end, .a(B) } enum B { .b(A) } fn wrap(b: B): A = A.a(b) fn back(a: A): B = B.b(a)")), `${allocDeclarations}type _L1m1A\`A\` = mu l. \`m#A.end\` | (\`m#A.a\`, mu l1. (\`m#B.b\`, l))\n\ntype _L1m1B\`B\` = mu l. (\`m#B.b\`, _L1m1A)\n\nfn _L1m4wrap\`wrap\`[_C0\`c\`: capture] {Alloc} (b: _L1m1B at {_C0}): return _L1m1A at {_C0, Alloc} :=\n  return { { roll { (\`m#A.a\`, b) } } : _L1m1A at {_C0, Alloc} }\n\nfn _L1m4back\`back\`[_C0\`c\`: capture] {Alloc} (a: _L1m1A at {_C0}): return _L1m1B at {_C0, Alloc} :=\n  return { { roll { (\`m#B.b\`, a) } } : _L1m1B at {_C0, Alloc} }\n`);
});

await test("Lumo lowering: blocks and matches sequence in value argument slots", () => {
  assert.equal(print(lower("enum Token { .token } fn f(x: ()) = x fn use(v: Token) = f({ let x = (); match v { Token.token => x } })")), "type _L1m5Token`Token` = `m#Token.token`\n\nfn _L1m1f`f` (x: ()): return () :=\n  return { x }\n\nfn _L1m3use`use` (v: _L1m5Token): return () :=\n  let t = let x = return { () } in { v } match { case `m#Token.token` => return { x } } in _L1m1f({ t })\n");
});

await test("Lumo lowering: integer addition calls core's Add impl, which it and its callers require IntAdd and Trap for", () => {
  const printed = print(lower("fn add1(a: i32): i32 = a + 1 fn main(): i32 = add1(41)"));
  assert.match(printed, /^fn _L4core\d+_I\d+_add`_I\d+_add` \{IntAdd\[i32, i32, i32\], Trap\} \(.*\n {2}perform IntAdd\[i32, i32, i32\]`trapping_add`/mu);
  // The unnamed impl that meets Add[i32] is known, so the call goes to its fn without building a handler.
  assert.match(printed, /^fn _L1m4add1`add1` \{IntAdd\[i32, i32, i32\], Trap\} .*\n {2}_L4core\d+_I\d+_add\(\{ a \}, \{ \{ `1` \} : i32 \}\)$/mu);
  assert.match(printed, /^fn _L1m4main`main` \{IntAdd\[i32, i32, i32\], Trap\}/mu);
});

await test("Lumo lowering: named construction preserves source evaluation order and positional layout", () => {
  assert.equal(print(lower("enum Pair { .pair { left: (), right: () } } fn left() = () fn right() = () fn make(): Pair = Pair.pair { right: right(), left: left() }")), "type _L1m4Pair`Pair` = (`m#Pair.pair`, (), ())\n\nfn _L1m4left`left` (): return () :=\n  return { () }\n\nfn _L1m5right`right` (): return () :=\n  return { () }\n\nfn _L1m4make`make` (): return _L1m4Pair :=\n  let t = _L1m5right() in let t$ = _L1m4left() in return { (`m#Pair.pair`, t$, t) }\n");
});

await test("Lumo lowering: a recursive variable pattern returns the original rolled value", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn id[T](xs: List[T]): List[T] = match xs { whole => whole }")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil` | (`m#List.cons`, _V0, l)\n\nfn _L1m2id`id`[_V0`T`, _C0`c`: capture] (xs: _L1m4List[_V0] at {_C0}): return _L1m4List[_V0] at {_C0} :=\n  let raw = return { unroll { xs } } in { raw } match { case whole => return { xs } }\n");
});

await test("Lumo lowering: recursive binders avoid parameter and enum names", () => {
  assert.equal(print(lower("enum l { .unit } enum List[l] { .nil, .cons(l, List[l]) }")), "type _L1m1l`l` = `m#l.unit`\n\ntype _L1m4List`List`[_V0`l`] = mu l1. `m#List.nil` | (`m#List.cons`, _V0, l1)\n");
});

await test("Lumo lowering: nested recursive patterns unroll each inspected list", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn nested(xs: List[()]) = match xs { List.nil => (), List.cons(x, List.nil) => x, List.cons(_, List.cons(_, ..)) => () }")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil` | (`m#List.cons`, _V0, l)\n\nfn _L1m6nested`nested`[_C0`c`: capture] (xs: _L1m4List[()] at {_C0}): return () :=\n  let raw = return { unroll { xs } } in { raw } match { case `m#List.nil` => return { () }, case (`m#List.cons`, p, p$) => let raw$ = return { unroll { p$ } } in { raw$ } match { case `m#List.nil` => return { p }, case (`m#List.cons`, p$$, p$$$) => return { () } } }\n");
});

await test("Lumo lowering: boxed let and function result slots thunk global computations", () => {
  assert.equal(print(lower("fn callback() = () fn save(): box fn () -> () = callback fn invoke() = { let cb: box fn () -> () = callback; cb() }")), "fn _L1m8callback`callback` (): return () :=\n  return { () }\n\nfn _L1m4save`save` (): return thunk fn () -> return () :=\n  return { thunk { force { _L1m8callback } } }\n\nfn _L1m6invoke`invoke` (): return () :=\n  let cb = return { thunk { force { _L1m8callback } } } in { force { cb } }()\n");
});

await test("Lumo lowering: fieldless recursive construction is rolled with a type assertion", () => {
  assert.equal(print(lower("enum List[T] { .nil, .cons(T, List[T]) } fn empty(): List[()] = List.nil")), "type _L1m4List`List`[_V0`T`] = mu l. `m#List.nil` | (`m#List.cons`, _V0, l)\n\nfn _L1m5empty`empty` (): return _L1m4List[()] :=\n  return { { roll { `m#List.nil` } } : _L1m4List[()] }\n");
});

await test("Lumo lowering: recursive match reconstruction retains boxed field captures", () => {
  assert.equal(print(lower("enum List { .nil, .cons(box fn () -> (), List) } fn rebuild(xs: List): List = match xs { List.nil => List.nil, List.cons(cb, tail) => List.cons(cb, tail) }")), `${allocDeclarations}type _L1m4List\`List\` = mu l. \`m#List.nil\` | (\`m#List.cons\`, thunk fn () -> return (), l)\n\nfn _L1m7rebuild\`rebuild\`[_C0\`c\`: capture] {Alloc} (xs: _L1m4List at {_C0}): return _L1m4List at {_C0, Alloc} :=\n  let raw = return { unroll { xs } } in { raw } match { case \`m#List.nil\` => return { { roll { \`m#List.nil\` } } : _L1m4List at {_C0, Alloc} }, case (\`m#List.cons\`, cb, tail) => return { { roll { (\`m#List.cons\`, cb, tail) } } : _L1m4List at {_C0, Alloc} } }\n`);
});


await test("Lumo lowering: a wildcard match binds a consumable fresh name", () => {
  assert.equal(print(lower("enum Bit { .on, .off } fn f(v: Bit) = match v { _ => () }")), "type _L1m3Bit`Bit` = `m#Bit.on` | `m#Bit.off`\n\nfn _L1m1f`f` (v: _L1m3Bit): return () :=\n  { v } match { case _$ => return { () } }\n");
});

// A recursive field is a cell its parent holds, so it is local wherever the parent is.
await test("Lumo lowering: extracting a recursive field keeps its parent's captures", () => {
  assert.equal(print(lower(`${boxedEnum} enum Nat { .z, .s(Nat) } enum Pair { .pair(T, Nat) } fn f(p: Pair): Nat = match p { Pair.pair(_, n) => n }`)), "type _L1m1T`T` = (`m#T.mk`, thunk fn () -> return ())\n\ntype _L1m3Nat`Nat` = mu l. `m#Nat.z` | (`m#Nat.s`, l)\n\ntype _L1m4Pair`Pair` = (`m#Pair.pair`, _L1m1T, _L1m3Nat)\n\nfn _L1m1f`f`[_C0`c`: capture] (p: _L1m4Pair at {_C0}): return _L1m3Nat at {_C0} :=\n  { p } match { case (`m#Pair.pair`, _$, n) => return { n } }\n");
});

await test("Lumo lowering: nested recursive construction inherits its slot captures", () => {
  assert.equal(print(lower(`${boxedEnum} enum L { .nil, .cons(T, L) } fn f(t: T): L = L.cons(t, L.nil)`)), `${allocDeclarations}type _L1m1T\`T\` = (\`m#T.mk\`, thunk fn () -> return ())\n\ntype _L1m1L\`L\` = mu l. \`m#L.nil\` | (\`m#L.cons\`, _L1m1T, l)\n\nfn _L1m1f\`f\`[_C0\`c\`: capture] {Alloc} (t: _L1m1T at {_C0}): return _L1m1L at {_C0, Alloc} :=\n  return { { roll { (\`m#L.cons\`, t, { roll { \`m#L.nil\` } } : _L1m1L at {_C0, Alloc}) } } : _L1m1L at {_C0, Alloc} }\n`);
});

// A recursive variant captures what each field holds and its Alloc; each field widens to that set.
await test("Lumo lowering: recursive construction captures the union of its fields' capture sets", () => {
  assert.match(print(lower(`${boxedEnum} enum L { .nil, .cons(T, L) } fn f(t: T, xs: L): L = L.cons(t, xs)`)), /fn _L1m1f`f`\[_C0`c`: capture, _C1`c1`: capture\] \{Alloc\} \(t: _L1m1T at \{_C0\}, xs: _L1m1L at \{_C1\}\): return _L1m1L at \{_C0, _C1, Alloc\} :=\n {2}return \{ \{ roll \{ \(`m#L\.cons`, t, xs\) \} \} : _L1m1L at \{_C0, _C1, Alloc\} \}/u);
});

await test("Lumo lowering: computation parameters require ten of each arithmetic cap, Trap, ten Compares, 90 IntCasts and Alloc", () => {
  const program = lower("fn apply(f: fn (i32) -> i32, x: i32): i32 = f(x)");
  assert.ok(print(program).includes(`fn _L1m5apply\`apply\` {${runtimeSet}}`));
  const apply = program.declarations.find((declaration) => declaration.kind === "functionDeclaration");
  assert.equal(apply?.kind, "functionDeclaration");
  const expectedEffects = 152;
  assert.equal(apply.effects.length, expectedEffects);
  const parameter = apply.parameters[0].type;
  assert.equal(parameter.kind, "function");
  assert.equal(effectKey(parameter.effects), effectKey(apply.effects));
});

await test("Lumo lowering: recursive callers reach the integer effect fixpoint without widening unrelated functions", () => {
  const program = lower("fn first(x: i32): i32 = second(x) fn second(x: i32): i32 = { let y = x + 1; first(y) } fn pure(): i32 = 0");
  const functions = program.declarations.filter((declaration) => declaration.kind === "functionDeclaration");
  const first = functions.find((fn) => fn.name === "_L1m5first");
  const second = functions.find((fn) => fn.name === "_L1m6second");
  assert.equal(effectKey(first?.effects ?? []), effectKey(second?.effects ?? []));
  assert.match(print(program), /fn _L1m5first`first` \{IntAdd\[i32, i32, i32\], Trap\}/u);
  assert.deepEqual(functions.find((fn) => fn.name === "_L1m4pure")?.effects, []);
});

await test("Lumo lowering: size integers stay abstract in LTIR with their own Add instance", () => {
  const program = lower("fn add(x: usize): usize = x + 1 fn apply(f: fn (isize) -> isize, x: isize): isize = f(x)");
  const printed = print(program);
  assert.match(printed, /fn _L1m3add`add` \{IntAdd\[usize, usize, usize\], Trap\} \(x: usize\): return usize/u);
  assert.ok(printed.includes(`fn _L1m5apply\`apply\` {${runtimeSet}}`));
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
  assert.match(print(lower("enum S { .a, .b } fn f(s: S): S = s")), /^type _L1m1S`S` = `m#S\.a` \| `m#S\.b`$/mu);
  assert.throws(() => lower("enum S { .a(i32) = 1, .b }"), /only an enum whose variants have no fields takes discriminants/u);
  assert.throws(() => lower("enum S { .a = 1, .b = 0, .c }"), /discriminant 1 is already a's/u);
  assert.throws(() => lower("enum S { .a = 2147483648 }"), /discriminant 2147483648 does not fit i32/u);
  assert.throws(() => lower("enum S { .a = 1u8 }"), /expected an integer without a suffix/u);
});

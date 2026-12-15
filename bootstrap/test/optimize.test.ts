import assert from "node:assert/strict";
import { checkLmir } from "#src/typing/program.ts";
import { optimize } from "#src/optimize/optimize.ts";
import { parseLmir } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";

// The LMIR e-graph layer (ltir.typ, 최적화): each optimized program must still check, so a rule that breaks typing fails here too.
const optimized = (source: string): string => {
  const program = parseLmir(source);
  const result = optimize(program, checkLmir(program));
  checkLmir(result);
  return print(result);
};

// The core declarations a cell-building term resolves Alloc against.
const allocDeclarations = [
  "cap Owner { `free`: fn (Block, usize) -> return () }",
  "cap Alloc { `allocate`: fn (usize, usize) -> return _L4core6Option[Block], `resize`: fn (Block, usize, usize) -> return _L4core4Bool, `remap`: fn (Block, usize, usize) -> return _L4core6Option[Block] }",
  "type _L4core4Bool = `core#Bool.false` | `core#Bool.true`",
  "type _L4core6Option[T] = `core#Option.none` | (`core#Option.some`, T)",
].join("\n");

await test("a let of an atomic value is substituted into its body", () => {
  const output = optimized("fn f(): return (i32, i32) := let x = return { `1` : i32 } in return (x, x)");
  assert.doesNotMatch(output, /let/u);
});

await test("a let whose computation performs is never dropped, even when unused", () => {
  const output = optimized("cap Log { `log`: fn () -> return () }\nfn f {Log} (): return () := let x = perform Log`log`() in return ()");
  assert.match(output, /perform Log`log`/u);
});

await test("a let nested in a let's value is merged into one chain", () => {
  const output = optimized("cap Log { `log`: fn () -> return i32 }\nfn f {Log} (): return i32 := let x = let y = perform Log`log`() in perform Log`log`() in return x");
  assert.doesNotMatch(output, /let \w+ = let/u);
});

await test("a match on a tuple just built takes the matching case", () => {
  const output = optimized("type T = (`a`, i32) | (`b`)\nfn f(n: i32): return i32 := { (`a`, n) : T } match { case (`a`, m) => return m, case (`b`) => return { `0` : i32 } }");
  assert.doesNotMatch(output, /match/u);
});

await test("a perform of a handler written in place becomes the clause, and the emptied with goes away", () => {
  const output = optimized("cap Twice { `twice`: fn (i32) -> return (i32, i32) }\nfn f(n: i32): return (i32, i32) := with { {t: Twice} = handler[(i32, i32)] { Twice { `twice`: fn (x: i32): return (i32, i32) := return (x, x) } } } in perform t`twice`(n)");
  assert.doesNotMatch(output, /with|perform|handler/u);
});

// Q2: calling an aborting clause directly would leave its abort at a with that the unused-handler rule then removes.
await test("a clause that aborts is not called directly, so its with keeps the abort boundary", () => {
  const output = optimized("cap Fail { `fail`: fn! (String) -> return String }\nfn main (): return String := let result = with { {c1: Fail} = handler[String] { Fail { `fail`: fn!(msg: String): return String := abort msg } } } in perform c1`fail`(`empty list`) in return result");
  assert.match(output, /with/u);
  assert.match(output, /perform c1`fail`/u);
});

// A clause written fn for an fn! operation does not abort, as its type says, so its perform becomes its body.
await test("a clause written fn for an fn! operation is called directly, and its with goes away", () => {
  const output = optimized("cap Fail { `fail`: fn! (String) -> return String }\nfn main (): return String := with { {c1: Fail} = handler[String] { Fail { `fail`: fn(msg: String): return String := return msg } } } in perform c1`fail`(`empty list`)");
  assert.doesNotMatch(output, /with|perform|handler/u);
});

await test("a call of a small global function is replaced by its body", () => {
  const output = optimized("fn id(x: i32): return i32 := return x\nfn f(n: i32): return i32 := id(n)");
  assert.doesNotMatch(output, /id\(/u);
});

// A body of more than R2's 16 terms: seven lets of a value, each three terms.
const bigBody = "let a = return x in let b = return a in let c = return b in let d = return c in let e = return d in let g = return e in let h = return g in return h";

await test("a call of a large global function stays a call", () => {
  assert.match(optimized(`fn big(x: i32): return i32 := ${bigBody}\nfn f(n: i32): return i32 := big(n)`), /big\(/u);
});

await test("#[inline] and #[inline(always)] lift R2's size limit", () => {
  assert.doesNotMatch(optimized(`#[inline] fn big(x: i32): return i32 := ${bigBody}\nfn f(n: i32): return i32 := big(n)`), /big\(/u);
  assert.doesNotMatch(optimized(`#[inline(always)] fn big(x: i32): return i32 := ${bigBody}\nfn f(n: i32): return i32 := big(n)`), /big\(/u);
});

await test("#[inline(never)] keeps a call of a small function", () => {
  assert.match(optimized("#[inline(never)] fn id(x: i32): return i32 := return x\nfn f(n: i32): return i32 := id(n)"), /id\(/u);
});

// Each call of an #[inline(always)] fn inside another is inlined too, however deep, since none is recursive.
await test("#[inline(always)] inlines through a chain of always fns", () => {
  const output = optimized(`#[inline(always)] fn big(x: i32): return i32 := ${bigBody}\n#[inline(always)] fn outer(x: i32): return i32 := let y = big(x) in big(y)\nfn f(n: i32): return i32 := outer(n)`);
  assert.doesNotMatch(output.slice(output.indexOf("fn f ")), /big\(|outer\(/u);
});

await test("an #[inline(always)] fn R2 can never inline is an error", () => {
  assert.throws(() => optimized("type B = (`t`) | (`f`)\n#[inline(always)] fn loop(b: B): return B := b match { case (`t`) => let v = return (`f`) in loop(v), case (`f`) => return (`f`) }"), /fn loop is #\[inline\(always\)\] but cannot be inlined: it calls itself, directly or through other fns/u);
});

// Inlining substitutes type arguments into types, not into the written forms a capability argument keeps as text, so
// R2 refuses only a generic fn whose capability argument names a type parameter (core's Vec index hands Raise[Missing]).
await test("a generic fn that hands a capability bound in its body is inlined", () => {
  const output = optimized("cap Get { `get`: fn () -> return i32 }\nfn use {Get} (n: i32): return i32 := perform Get`get`()\n#[inline(always)] fn wrap[T] (x: T): return i32 := with { {g: Get} = handler[i32] { Get { `get`: fn (): return i32 := return { `0` : i32 } } } } in use{Get: { g }}({ `1` : i32 })\nfn f(n: i32): return i32 := wrap[i32]({ n })");
  assert.doesNotMatch(output, /fn f [^\n]*\n[^\n]*(?:wrap|use)\[?/u);
});

await test("a generic fn that hands a capability written with its type parameter is not inlined", () => {
  assert.throws(() => optimized("cap Box[A] { `get`: fn () -> return i32 }\nfn use[A] {Box[A]} (n: i32): return i32 := perform Box[A]`get`()\n#[inline(always)] fn wrap[T] {Box[T]} (x: T): return i32 := use[T]{Box[T]: Box[T]}({ `1` : i32 })\nfn f {Box[i32]} (n: i32): return i32 := wrap[i32]({ n })"), /fn wrap is #\[inline\(always\)\] but cannot be inlined: it hands a capability whose written form names a type parameter/u);
});

// A fn that may abort is inlined where the caller hands each cap it aborts through as a handler variable: its aborts
// End the same with, now in the same body. One that aborts through a cap from the caller's own effects stays a call.
await test("a call of an fn! fn that aborts only to a handler the caller hands is inlined", () => {
  const output = optimized("cap Fail { `fail`: fn! () -> return i32 }\ncap Stop { `stop`: fn () -> return i32 }\nfn! g {Fail} (n: i32): return i32 := perform Fail`fail`()\nfn f {Stop} (n: i32): return i32 := with { {h: Fail} = handler[i32] { Fail { `fail`: fn! {Stop} (): return i32 := perform Stop`stop`() } } } in g{Fail: { h }}({ n })");
  assert.match(output, /fn f [^\n]*\n[^\n]*perform h`fail`/u);
  assert.doesNotMatch(output, /fn f [^\n]*\n[^\n]*g\{/u);
});

await test("a call of an fn! fn that aborts through the caller's own cap stays a call", () => {
  assert.match(optimized("cap Fail { `fail`: fn! () -> return i32 }\nfn! g {Fail} (n: i32): return i32 := perform Fail`fail`()\nfn! f {Fail} (n: i32): return i32 := g({ n })"), /fn! f [^\n]*\n {2}g\(/u);
  assert.throws(() => optimized("cap Fail { `fail`: fn! () -> return i32 }\n#[inline(always)] fn! g {Fail} (n: i32): return i32 := perform Fail`fail`()\nfn! f {Fail} (n: i32): return i32 := g({ n })"), /cannot inline this call of g, which is #\[inline\(always\)\]: [^\n]*it may abort through a cap the call does not hand as a handler/u);
});

await test("LMIR reads and prints a fn's inline attribute", () => {
  for (const attribute of ["#[inline] ", "#[inline(always)] ", "#[inline(never)] "]) {
    assert.match(print(parseLmir(`${attribute}fn id(x: i32): return i32 := return x`)), new RegExp(`^${attribute.replaceAll(/[[\]()]/gu, String.raw`\$&`)}fn id`, "u"));
  }
  assert.throws(() => parseLmir("#[inline(sometimes)] fn id(x: i32): return i32 := return x"), /inline takes always or never/u);
  assert.throws(() => parseLmir("#[inline] #[inline(never)] fn id(x: i32): return i32 := return x"), /a fn takes one inline attribute/u);
  assert.throws(() => parseLmir("#[test] fn id(x: i32): return i32 := return x"), /unknown attribute test/u);
});

// R2 decides recursion by call-graph SCC, so a mutually recursive pair stays a pair of calls.
await test("mutually recursive functions are not inlined into each other", () => {
  const output = optimized("type B = (`t`) | (`f`)\nfn even(b: B): return B := b match { case (`t`) => let v = return (`f`) in odd(v), case (`f`) => return (`t`) }\nfn odd(b: B): return B := b match { case (`t`) => let v = return (`f`) in even(v), case (`f`) => return (`f`) }");
  assert.match(output, /odd\(/u);
  assert.match(output, /even\(/u);
});

// Q1: with an Alloc in scope, building a handler that captures calls that Alloc's allocate, so removing it would remove an
// Allocation the user's allocator observes.
await test("an unused handler that captures a value is kept, since building it calls the Alloc in scope", () => {
  const output = optimized([allocDeclarations, "cap Get { `get`: fn () -> return i32 }\nfn f {Alloc} (n: i32): return i32 := with { {g: Get} = handler[i32] { Get { `get`: fn (): return i32 := return n } } } in return n"].join("\n"));
  assert.match(output, /handler/u);
});

// Regression: rule 10 removed the whole entry, so the perform that ran before the handler was built went with it.
await test("a handler entry whose computation performs is never removed", () => {
  const output = optimized("cap Log { `log`: fn () -> return () }\ncap Get { `get`: fn () -> return i32 }\nfn f {Log} (n: i32): return i32 := with { {g: Get} = let u = perform Log`log`() in handler[i32] { Get { `get`: fn (): return i32 := return { `0` : i32 } } } } in return n");
  assert.match(output, /perform Log`log`/u);
});

// Regression: a capability named by its written form is no slot, so the let looked free of captures and was dropped
// With the allocate call that building the thunk makes.
await test("an unused thunk that captures an ambient capability is kept", () => {
  const output = optimized([allocDeclarations, "cap Log { `log`: fn () -> return () }\nfn f {Alloc, Log} (n: i32): return i32 := let t = return thunk perform Log`log`() in return n"].join("\n"));
  assert.match(output, /thunk/u);
});

await test("an unused handler that captures nothing is removed", () => {
  const output = optimized("cap Get { `get`: fn () -> return i32 }\nfn f(n: i32): return i32 := with { {g: Get} = handler[i32] { Get { `get`: fn (): return i32 := return { `0` : i32 } } } } in return n");
  assert.doesNotMatch(output, /handler|with/u);
});

// Regression: a binder renamed to dodge a shadowed name was spelled `x$o1`, which the ident token rejects, so the vesta build
// Failed when it parsed the printed program again.
await test("a binder renamed against shadowing prints as a name the parser reads back", () => {
  const output = optimized("cap Get { `get`: fn () -> return i32 }\nfn f {Get} (x: i32): return (i32, i32) := let y = return x in let x = perform Get`get`() in return (x, y)");
  assert.match(output, /let x_o1 = /u);
  assert.doesNotThrow(() => parseLmir(output));
});

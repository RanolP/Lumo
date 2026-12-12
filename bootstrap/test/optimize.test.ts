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
  const output = optimized("cap Fail { `fail`: fn! (String) -> return String }\nfn main (): return String := let result = with { {c1: Fail} = handler[String] { Fail { `fail`: fn(msg: String): return String := abort msg } } } in perform c1`fail`(`empty list`) in return result");
  assert.match(output, /with/u);
  assert.match(output, /perform c1`fail`/u);
});

await test("a call of a small global function is replaced by its body", () => {
  const output = optimized("fn id(x: i32): return i32 := return x\nfn f(n: i32): return i32 := id(n)");
  assert.doesNotMatch(output, /id\(/u);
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

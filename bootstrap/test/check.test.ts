import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { check } from "#src/typing/program.ts";
import { parse } from "#src/parse.ts";

test("check accepts aliases, mu roll/unroll, bundles, and mutual top-level recursion", async () => {
  for (const name of ["hello", "list", "loop", "with", "handler-reuse", "mutual"]) {
    const source = await readFile(new URL(`../examples/${name}.ltir`, import.meta.url), "utf8");
    assert.doesNotThrow(() =>{  check(parse(source)); }, name);
  }
});

test("check rejects a located non-exhaustive match", async () => {
  const source = await readFile(new URL("fixtures/type-error.ltir", import.meta.url), "utf8");
  assert.throws(() =>{  check(parse(source)); }, /5:10: non-exhaustive match/u);
});

test("using a name twice without dup is rejected", () => {
  const source = "fn bad(x: `x`): return (`x`, `x`) := return (x, x)";
  assert.throws(() =>{  check(parse(source)); }, /linear value 'x' must be consumed exactly once, found 2 uses/u);
});

test("an unused let binding is rejected as a leak", () => {
  const source = "fn bad(): return () := let x = return () in return ()";
  assert.throws(() =>{  check(parse(source)); }, /linear value 'x' is never consumed/u);
});

test("a match branch that does not consume a binding is rejected", () => {
  const source = "fn bad(x: (), choice: `use` | `skip`): return () := choice match { case `use` => let _ = drop x in return (), case `skip` => return () }";
  assert.throws(() =>{  check(parse(source)); }, /linear value 'x' is never consumed/u);
});

test("dup binds a fresh name and both are consumed exactly once", () => {
  const source = "fn pair(x: String): return (String, String) := let y = dup x in return (y, x)";
  assert.doesNotThrow(() =>{  check(parse(source)); });
});

test("check reports unsupported non-star kinds", () => {
  const source = "fn bad[F: * -> *](x: `x`): return `x` := return x";
  assert.throws(() =>{  check(parse(source)); }, /unsupported kind annotation '\* -> \*'/u);
});

// Regression: `Cb{Log}` must expand to `{Log} () -> return ()`, not leave the row parameter unbound.
test("an alias effect parameter given a concrete capability fixes the callback's effect set", () => {
  const declarations = "cap Log { `log`: () -> return () }\ncap Fail { `fail`: () -> return () }\ntype Cb{..e} = {..e} () -> return ()\nfn use(f: thunk Cb{Log}): return () := let _ = drop f in return ()\n";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn logged {Log} (): return () := perform Log\`log\`()\nfn main (): return () := use(logged)`)); });
  assert.throws(() => { check(parse(`${declarations}fn failing {Fail} (): return () := perform Fail\`fail\`()\nfn main (): return () := use(failing)`)); }, /6:30: type mismatch: expected thunk \{Log\} \(\) -> return \(\), found thunk \{Fail\} \(\) -> return \(\)/u);
});

// Regression: a row inside an alias's effect argument in an operation type must take the perform site's effects, and the alias body's own Log merges with the argument's.
test("a row variable passed to an alias is instantiated at the perform site", () => {
  const declarations = "cap Log { `log`: () -> return () }\ncap Fail { `fail`: () -> return () }\ntype LogAnd{..e} = {Log, ..e} () -> return ()\ncap Each { `each`: {..e} (f: thunk LogAnd{Log, ..e}) -> return () }\nfn both {Log, Fail} (): return () := let _ = perform Log`log`() in perform Fail`fail`()\n";
  const each = "with handler[()] { Each { `each`: fn {..e} (f: thunk LogAnd{Log, ..e}): return () := let _ = drop f in return () } } in with handler[()] { Log { `log`: fn(): return () := return () } } in ";
  const fail = "with handler[()] { Fail { `fail`: fn(): return () := return () } } in ";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn main (): return () := ${each}${fail}perform Each\`each\`(both)`)); });
  assert.throws(() => { check(parse(`${declarations}fn main (): return () := ${each}perform Each\`each\`(both)`)); }, /type mismatch: expected thunk \{Log, Each\} \(\) -> return \(\), found thunk \{Log, Fail\} \(\) -> return \(\)/u);
});

// Regression: a missing or extra effect set argument would otherwise leave a row unbound or be silently ignored.
test("an alias effect set argument count must match its declaration", () => {
  assert.throws(() => { check(parse("type Cb{..e} = {..e} () -> return ()\nfn use(f: thunk Cb): return () := let _ = drop f in return ()")); }, /type 'Cb' expects 1 effect set argument\(s\), found 0/u);
  assert.throws(() => { check(parse("type P = () -> return ()\nfn use(f: thunk P{}): return () := let _ = drop f in return ()")); }, /type 'P' expects 0 effect set argument\(s\), found 1/u);
});

// Regression: a row the alias body leaves free was captured by an argument row of the same name, so `H{..f}` wrongly equalled a type whose rows are all `..f`.
test("an alias effect argument does not capture a row the alias body leaves free", () => {
  const source = "type H{..e} = {..f} (thunk {..f} () -> return (), thunk {..e} () -> return ()) -> return ()\ntype G = {..f} (thunk {..f} () -> return (), thunk {..f} () -> return ()) -> return ()\nfn id {..f} (k: thunk H{..f}): return thunk G := return k";
  assert.throws(() => { check(parse(source)); }, /3:50: type mismatch: .*found return thunk \{\.\.f\$0\} \(thunk \{\.\.f\$0\} \(\) -> return \(\), thunk \{\.\.f\} \(\) -> return \(\)\) -> return \(\)/u);
});

// Regression: only top-level results were checked, so a local fn could give a never-returning body the value type String.
test("a local fn result must be a computation type", () => {
  const source = "fn f(): return () := let t = return thunk fn(x: String): String := let _ = drop x in join j() := jump j() in jump j() in let _ = drop t in return ()";
  assert.throws(() =>{  check(parse(source)); }, /1:58: a function result must be a computation type/u);
});

test("LTIR rejects re-binding an in-scope name", () => {
  const source = "fn bad(x: `x`): return `x` := let x = return x in return x";
  assert.throws(() =>{  check(parse(source)); }, /name 'x' is already bound; LTIR names are SSA/u);
});

test("LTIR accepts the same name in sibling match branches", () => {
  const source = "fn choose(x: (`a`, `x`) | (`b`, `x`)): return `x` := x match { case (`a`, value) => return value, case (`b`, value) => return value }";
  assert.doesNotThrow(() =>{  check(parse(source)); });
});

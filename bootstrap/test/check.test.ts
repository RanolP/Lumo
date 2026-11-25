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

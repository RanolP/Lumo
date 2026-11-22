import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { check } from "../src/check.ts";
import { parse } from "../src/parse.ts";

test("check accepts aliases, mu roll/unroll, bundles, and mutual top-level recursion", async () => {
  for (const name of ["hello", "list", "loop", "with", "handler-reuse", "mutual"]) {
    const source = await readFile(new URL(`../examples/${name}.ltir`, import.meta.url), "utf8");
    assert.doesNotThrow(() => check(parse(source)), name);
  }
});

test("check rejects a located non-exhaustive match", async () => {
  const source = await readFile(new URL("./fixtures/type-error.ltir", import.meta.url), "utf8");
  assert.throws(() => check(parse(source)), /5:10: non-exhaustive match/u);
});

test("check rejects a linear parameter used twice", () => {
  const source = "fn bad(x: `x`): return (`x`, `x`) := return (x, x)";
  assert.throws(() => check(parse(source)), /linear value 'x' must be consumed exactly once, found 2 uses/u);
});

test("check reports unsupported non-star kinds", () => {
  const source = "fn bad[F: * -> *](x: `x`): return `x` := return x";
  assert.throws(() => check(parse(source)), /unsupported kind annotation '\* -> \*'/u);
});

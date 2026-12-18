import { Reach, optimizeCached } from "#src/optimize/optimize-cache.ts";
import type { FunctionDeclaration } from "#src/syntax.ts";
import type { Queries } from "#src/query.ts";
import assert from "node:assert/strict";
import { computing } from "#src/query.ts";
import { counted } from "./counted-queries.ts";
import { optimize } from "#src/optimize/optimize.ts";
import { parseLmir } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";

// The handler, and how many functions it optimized since it was last asked.
const memoryCache = (): { readonly queries: Queries; readonly misses: () => number } => {
  const { queries, ran, reset } = counted();
  return { queries, misses: (): number => { const count = ran("lumo.optimize").length; reset(); return count; } };
};

const program = "fn id(x: i32): return i32 := return x\nfn f(n: i32): return i32 := id(n)\nfn g(): return () := return ()\n";
const functionCount = 3;
const optimizedWith = (source: string, queries: Queries = computing): string => print(optimize(parseLmir(source), queries));

await test("a function's optimization is kept, the same as without a cache, and taken back whole", () => {
  const { queries, misses } = memoryCache();
  assert.equal(optimizedWith(program, queries), optimizedWith(program));
  assert.equal(misses(), functionCount);
  assert.equal(optimizedWith(program, queries), optimizedWith(program));
  assert.equal(misses(), 0);
});

await test("editing a function optimizes again it and the functions that reach it, and no other", () => {
  const { queries, misses } = memoryCache();
  optimizedWith(program, queries);
  misses();
  const edited = program.replace("fn id(x: i32): return i32 := return x", "fn id(x: i32): return i32 := let y = return x in return y");
  assert.equal(optimizedWith(edited, queries), optimizedWith(edited));
  assert.equal(misses(), ["id", "f"].length);
});

// The program parsed, and its function of the name.
const declared = (name: string): { readonly parsed: ReturnType<typeof parseLmir>; readonly declaration: FunctionDeclaration } => {
  const parsed = parseLmir(program);
  const declaration = parsed.declarations.find((each): each is FunctionDeclaration => each.kind === "functionDeclaration" && each.name === name);
  if (declaration === undefined) { throw new Error(`${name} is declared`); }
  return { parsed, declaration };
};

await test("a kept optimization is not used once a name its decoder asked about is a global or stops being one", () => {
  const { queries } = memoryCache();
  const { parsed, declaration } = declared("g");
  const runs: string[] = [];
  const optimizeWith = (taken: boolean): FunctionDeclaration => optimizeCached(declaration, { queries, reach: new Reach(parsed, queries), reserved: { has: (): boolean => taken }, optimize: (reserved) => { runs.push(String(reserved.has("x"))); return declaration; } });
  optimizeWith(false);
  optimizeWith(false);
  optimizeWith(true);
  assert.deepEqual(runs, ["false", "true"]);
});

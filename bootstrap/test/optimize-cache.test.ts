import { Reach, optimizeCached } from "#src/optimize/optimize-cache.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import type { FunctionDeclaration } from "#src/syntax.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { optimize } from "#src/optimize/optimize.ts";
import { parseLmir } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";

// A cache in memory that counts the lookups it did not have.
const memoryCache = (): { readonly cache: CompileCache; readonly misses: () => number } => {
  const values = new Map<string, string>();
  const missed = { count: 0 };
  const cache: CompileCache = {
    hash: (text) => createHash("sha256").update(text).digest("hex"),
    get: (kind, key): string | undefined => {
      const value = values.get(`${kind}:${key}`);
      if (value === undefined) { missed.count += 1; }
      return value;
    },
    set: (kind, key, value): void => { values.set(`${kind}:${key}`, value); },
  };
  return { cache, misses: (): number => { const { count } = missed; missed.count = 0; return count; } };
};

const program = "fn id(x: i32): return i32 := return x\nfn f(n: i32): return i32 := id(n)\nfn g(): return () := return ()\n";
const functionCount = 3;
const optimizedWith = (source: string, cache?: Readonly<CompileCache>): string => print(optimize(parseLmir(source), cache));

await test("a function's optimization is kept, the same as without a cache, and taken back whole", () => {
  const { cache, misses } = memoryCache();
  assert.equal(optimizedWith(program, cache), optimizedWith(program));
  assert.equal(misses(), functionCount);
  assert.equal(optimizedWith(program, cache), optimizedWith(program));
  assert.equal(misses(), 0);
});

await test("editing a function optimizes again it and the functions that reach it, and no other", () => {
  const { cache, misses } = memoryCache();
  optimizedWith(program, cache);
  misses();
  const edited = program.replace("fn id(x: i32): return i32 := return x", "fn id(x: i32): return i32 := let y = return x in return y");
  assert.equal(optimizedWith(edited, cache), optimizedWith(edited));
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
  const { cache } = memoryCache();
  const { parsed, declaration } = declared("g");
  const runs: string[] = [];
  const optimizeWith = (taken: boolean): FunctionDeclaration => optimizeCached(declaration, { cache, reach: new Reach(parsed, cache), reserved: { has: (): boolean => taken }, optimize: (reserved) => { runs.push(String(reserved.has("x"))); return declaration; } });
  optimizeWith(false);
  optimizeWith(false);
  optimizeWith(true);
  assert.deepEqual(runs, ["false", "true"]);
});

import { checkLmir, validateLmir } from "#src/typing/program.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseLmir } from "#src/parse.ts";
import { test } from "node:test";

interface Counted { readonly cache: CompileCache; readonly misses: () => number; readonly reset: () => void }

// A cache in memory that counts the lookups it did not have.
const memoryCache = (): Counted => {
  const values = new Map<string, string>();
  let missed = 0;
  const cache: CompileCache = {
    hash: (text) => createHash("sha256").update(text).digest("hex"),
    get: (kind, key) => {
      const value = values.get(`${kind}:${key}`);
      if (value === undefined) { missed += 1; }
      return value;
    },
    set: (kind, key, value) => { values.set(`${kind}:${key}`, value); },
  };
  return { cache, misses: (): number => missed, reset: (): void => { missed = 0; } };
};

const program = "fn one(): return () := return ()\nfn two(): return () := return ()\nfn main(): return () := return ()\n";
const functionCount = 3;

await test("a function's verdict is kept, so a second check of the same program checks nothing", () => {
  const { cache, misses, reset } = memoryCache();
  validateLmir(parseLmir(program), cache);
  assert.equal(misses(), functionCount);
  reset();
  validateLmir(parseLmir(program), cache);
  assert.equal(misses(), 0);
});

const changed = ["two", "three"];
const moved = (text: string): string => `\n\n${text}`;

await test("a function whose code and the signatures it names are unchanged keeps its verdict when another function changes", () => {
  const { cache, misses, reset } = memoryCache();
  validateLmir(parseLmir(program), cache);
  reset();
  validateLmir(parseLmir(`${program.replace("fn two(): return () := return ()", "fn two(x: ()): return () := return x")}fn three(): return () := return ()\n`), cache);
  assert.equal(misses(), changed.length);
});

await test("a function keeps its verdict when lines above it move", () => {
  const { cache, misses, reset } = memoryCache();
  validateLmir(parseLmir(program), cache);
  reset();
  validateLmir(parseLmir(moved(program)), cache);
  assert.equal(misses(), 0);
});

const broken = "fn one(): return i32 := return ()\n";

// The message of the error the uncached check throws for broken.
const uncachedError = (): string => {
  try {
    checkLmir(parseLmir(broken));
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
};

await test("a failing function is checked again, so its error is the uncached check's", () => {
  const { cache, misses, reset } = memoryCache();
  const expected = uncachedError();
  assert.notEqual(expected, "");
  assert.throws(() => { validateLmir(parseLmir(broken), cache); }, { message: expected });
  reset();
  assert.throws(() => { validateLmir(parseLmir(broken), cache); }, { message: expected });
  assert.equal(misses(), 1);
});

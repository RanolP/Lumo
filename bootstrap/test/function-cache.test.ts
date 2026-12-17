import { checkLmir, validateLmir } from "#src/typing/program.ts";
import assert from "node:assert/strict";
import { counted } from "./counted-queries.ts";
import { parseLmir } from "#src/parse.ts";
import { test } from "node:test";

const program = "fn one(): return () := return ()\nfn two(): return () := return ()\nfn main(): return () := return ()\n";
const functionCount = 3;

await test("a function's verdict is kept, so a second check of the same program checks nothing", () => {
  const { queries, ran, reset } = counted();
  const misses = (): number => ran("lumo.check").length;
  validateLmir(parseLmir(program), queries);
  assert.equal(misses(), functionCount);
  reset();
  validateLmir(parseLmir(program), queries);
  assert.equal(misses(), 0);
});

const changed = ["two", "three"];
const moved = (text: string): string => `\n\n${text}`;

await test("a function whose code and the signatures it names are unchanged keeps its verdict when another function changes", () => {
  const { queries, ran, reset } = counted();
  const misses = (): number => ran("lumo.check").length;
  validateLmir(parseLmir(program), queries);
  reset();
  validateLmir(parseLmir(`${program.replace("fn two(): return () := return ()", "fn two(x: ()): return () := return x")}fn three(): return () := return ()\n`), queries);
  assert.equal(misses(), changed.length);
});

await test("a function keeps its verdict when lines above it move", () => {
  const { queries, ran, reset } = counted();
  const misses = (): number => ran("lumo.check").length;
  validateLmir(parseLmir(program), queries);
  reset();
  validateLmir(parseLmir(moved(program)), queries);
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
  const { queries, ran, reset } = counted();
  const misses = (): number => ran("lumo.check").length;
  const expected = uncachedError();
  assert.notEqual(expected, "");
  assert.throws(() => { validateLmir(parseLmir(broken), queries); }, { message: expected });
  reset();
  assert.throws(() => { validateLmir(parseLmir(broken), queries); }, { message: expected });
  assert.equal(misses(), 1);
});

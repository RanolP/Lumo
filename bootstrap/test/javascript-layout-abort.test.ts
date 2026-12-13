import assert from "node:assert/strict";
import { layoutSource } from "#runtime/layout.ts";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const callable = (value: unknown): value is (...args: readonly unknown[]) => unknown => typeof value === "function";
const member = (holder: unknown, name: string): ((...args: readonly unknown[]) => unknown) => {
  assert.ok(typeof holder === "object" && holder !== null);
  const value: unknown = Reflect.get(holder, name);
  assert.ok(callable(value), `the layout handler has ${name}`);
  return value;
};

// Regression: when claim had to move a Region and the new one could not be allocated, it wrote into the abort value that
// AllocError's clause returned as if it were a Region, so the abort never reached the program's with.
await test("claim returns the abort of AllocError when the moved Region cannot be allocated", () => {
  const factory: unknown = runInNewContext(layoutSource);
  assert.ok(callable(factory));
  const handler = factory(true);
  const [empty, claim] = [member(handler, "empty"), member(handler, "claim")];
  // Far more slots than an array can hold, so the new Region cannot be made.
  const unallocatable = Number.MAX_SAFE_INTEGER;
  const aborted = Object.freeze([Symbol("abort"), Symbol("boundary"), "none"]);
  const capabilities = (): readonly [unknown, { readonly out_of_memory: () => unknown }] => [undefined, { out_of_memory: () => aborted }];
  assert.equal(claim(capabilities, empty(), 0, 0, unallocatable), aborted);
});

import assert from "node:assert/strict";
import { byteSource } from "#runtime/layout.ts";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const callable = (value: unknown): value is (...args: readonly unknown[]) => unknown => typeof value === "function";
const member = (holder: unknown, name: string): ((...args: readonly unknown[]) => unknown) => {
  assert.ok(typeof holder === "object" && holder !== null);
  const value: unknown = Reflect.get(holder, name);
  assert.ok(callable(value), `the handler has ${name}`);
  return value;
};

// Regression: when bytes had to move and the new Region could not be allocated, the runtime wrote into the abort value that
// AllocError's clause returned as if it were a Region, so the abort never reached the program's with.
await test("append returns the abort of AllocError when the moved bytes cannot be allocated", () => {
  const factory: unknown = runInNewContext(byteSource);
  assert.ok(callable(factory));
  const handler = factory(false);
  const [empty, append] = [member(handler, "empty"), member(handler, "append")];
  // Far more bytes than an array can hold, so the new Region cannot be made.
  const unallocatable = { $region: { store: { bytes: [], claimed: 0 }, diff: undefined }, $start: 0, $len: Number.MAX_SAFE_INTEGER };
  const aborted = Object.freeze([Symbol("abort"), Symbol("boundary"), "none"]);
  const capabilities = (): readonly [unknown, { readonly out_of_memory: () => unknown }] => [undefined, { out_of_memory: () => aborted }];
  assert.equal(append(capabilities, empty(), unallocatable), aborted);
});

import assert from "node:assert/strict";
import { byteSource } from "#runtime/arrays.ts";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const callable = (value: unknown): value is (...args: readonly unknown[]) => unknown => typeof value === "function";
const member = (holder: unknown, name: string): ((...args: readonly unknown[]) => unknown) => {
  assert.ok(typeof holder === "object" && holder !== null);
  const value: unknown = Reflect.get(holder, name);
  assert.ok(callable(value), `the handler has ${name}`);
  return value;
};

// Regression: when bytes had to move and the new buffer could not be allocated, the runtime wrote into the abort value that
// AllocError's clause returned as if it were the buffer, so the abort never reached the program's with.
await test("with_room and append return the abort of AllocError when the bytes cannot be allocated", () => {
  const factory: unknown = runInNewContext(byteSource);
  assert.ok(callable(factory));
  const handler = factory(false);
  const [empty, withRoom, append] = [member(handler, "empty"), member(handler, "with_room"), member(handler, "append")];
  // More bytes than an array buffer can hold.
  const length = Number.MAX_SAFE_INTEGER;
  const aborted = Object.freeze([Symbol("abort"), Symbol("boundary"), "none"]);
  const capabilities = (): readonly [unknown, { readonly out_of_memory: () => unknown }] => [undefined, { out_of_memory: () => aborted }];
  assert.equal(withRoom(capabilities, length), aborted);
  assert.equal(append(capabilities, empty(), { length }), aborted);
});

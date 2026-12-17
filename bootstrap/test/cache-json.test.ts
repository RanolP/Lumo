import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

await test("a value read back from cache JSON equals it, bigints and undefined fields included", () => {
  const value = { kind: "import", alias: undefined, size: 12_345_678_901_234_567_890n, items: [{ name: "a", rest: undefined }, 1, "b"] };
  const back = fromJson(toJson(value));
  assert.deepStrictEqual(back, value);
  assert.ok(Object.hasOwn(back, "alias"));
});

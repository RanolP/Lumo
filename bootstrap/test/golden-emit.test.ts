import assert from "node:assert/strict";
import { checkGoldenEmit } from "./golden-emit.ts";
import { test } from "node:test";

await test("bootstrap backends preserve the golden outputs byte for byte", async () => {
  assert.ok(await checkGoldenEmit(), "bootstrap backend output differs from the golden files");
});

import assert from "node:assert/strict";
import { counted } from "./counted-queries.ts";
import { parse } from "#src/lumo/parse.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";
import { test } from "node:test";

await test("a kept parse is read back equal to a fresh one, and a new source is parsed", () => {
  const { queries, ran } = counted();
  const kept = "import demo.util\nfn main(): i32 = 1\n";
  const fresh = "fn other(): i32 = 2\n";
  parse(kept, queries);
  assert.deepStrictEqual(parse(kept, queries), readLumo(kept));
  assert.deepStrictEqual(parse(fresh, queries), readLumo(fresh));
  assert.deepEqual(ran("lumo.parse"), [kept, fresh]);
});

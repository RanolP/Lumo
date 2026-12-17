import { keepParses, parse } from "#src/lumo/parse.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readLumo } from "#src/stage0/lumo-ast.ts";
import { test } from "node:test";
import { toJson } from "#src/lumo/cache-json.ts";

const hash = (text: string): string => createHash("sha256").update(text).digest("hex");

// A cache that holds what another process kept, and records what is asked of it.
const holding = (entries: Readonly<Record<string, string>>): { readonly cache: CompileCache; readonly asked: string[]; readonly set: string[] } => {
  const asked: string[] = [];
  const set: string[] = [];
  return { asked, set, cache: { hash, get: (kind, key): string | undefined => { asked.push(kind); return entries[key]; }, set: (kind): void => { set.push(kind); } } };
};

await test("a parse kept in the cache is read back equal to a fresh one, and a new source is parsed and kept", () => {
  const kept = "import demo.util\nfn main(): i32 = 1\n";
  const fresh = "fn other(): i32 = 2\n";
  const { cache, asked, set } = holding({ [hash(kept)]: toJson(readLumo(kept)) });
  keepParses(cache);
  try {
    assert.deepStrictEqual(parse(kept), readLumo(kept));
    assert.deepStrictEqual(parse(fresh), readLumo(fresh));
    assert.deepEqual([asked, set], [["lumo.parse", "lumo.parse"], ["lumo.parse"]]);
  } finally {
    keepParses();
  }
});

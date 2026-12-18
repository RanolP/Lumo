import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { Store } from "#cache/store.ts";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { treeDigest } from "#cache/tree.ts";

await test("a tree's digest follows its files' content and names, not where the tree is", async () => {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "lumo-tree-"));
  const store = await Store.open(path.join(scratch, "store"));
  const tree = async (name: string, files: Readonly<Record<string, string>>): Promise<string> => {
    const base = path.join(scratch, name);
    await mkdir(path.join(base, "src", "inner"), { recursive: true });
    await Promise.all(Object.entries(files).map(async ([file, text]) => writeFile(path.join(base, "src", file), text)));
    return treeDigest(store, base, [path.join(base, "src")]);
  };
  try {
    const one = await tree("one", { "a.ts": "a", "inner/b.ts": "b" });
    assert.equal(await tree("two", { "a.ts": "a", "inner/b.ts": "b" }), one);
    assert.notEqual(await tree("three", { "a.ts": "a", "inner/b.ts": "c" }), one);
    assert.notEqual(await tree("four", { "a.ts": "a", "inner/c.ts": "b" }), one);
  } finally {
    store.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

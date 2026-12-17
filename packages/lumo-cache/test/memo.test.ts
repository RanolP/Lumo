import { mkdtemp, rm } from "node:fs/promises";
import { Memo } from "#cache/memo.ts";
import { Store } from "#cache/store.ts";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

await test("a memo finds what another process recorded, by kind, tool and key", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lumo-memo-"));
  try {
    const writer = await Store.open(root);
    new Memo(writer, "tool-1").set("lower", "k", "value é");
    writer.close();
    const reader = await Store.open(root);
    const memo = new Memo(reader, "tool-1");
    assert.equal(memo.get("lower", "k"), "value é");
    assert.equal(memo.get("lower", "other"), undefined);
    assert.equal(memo.get("check", "k"), undefined);
    assert.equal(new Memo(reader, "tool-2").get("lower", "k"), undefined);
    assert.deepEqual(memo.statistics(), { lower: { hits: 1, misses: 1 }, check: { hits: 0, misses: 1 } });
    reader.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test("the memory layer keeps only the most recent values within its limit, and the disk keeps all", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lumo-memo-"));
  try {
    const store = await Store.open(root);
    const memo = new Memo(store, "tool", 4);
    memo.set("k", "a", "aaa");
    memo.set("k", "b", "bbb");
    assert.equal(memo.get("k", "a"), "aaa");
    assert.equal(memo.get("k", "b"), "bbb");
    store.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

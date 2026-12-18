import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { Store } from "#cache/store.ts";
import assert from "node:assert/strict";
import { digest } from "#cache/hash.ts";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const withStore = async (body: (store: Store) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lumo-store-"));
  const store = await Store.open(root);
  try {
    await body(store);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
};

await test("the store drops a corrupt blob instead of returning it, and a result whose blob is gone is a miss", async () => {
  await withStore(async (store) => {
    const hash = await store.put("hello");
    await store.record("k", { outputs: { out: hash } });
    await writeFile(store.blobPath(hash), "tampered");
    await assert.rejects(store.get(hash), /was corrupt and has been removed/u);
    assert.equal(await store.result("k"), undefined);
  });
});

await test("collection evicts the least recently used entries until the store fits", async () => {
  await withStore(async (store) => {
    const old = await store.put("x".repeat(100));
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    const recent = await store.put("y".repeat(100));
    const collected = await store.collect({ maxBytes: 150, maxAgeMilliseconds: 60_000 });
    assert.equal(collected.removed, 1);
    const left = await readdir(path.dirname(store.blobPath(recent)));
    assert.ok(left.includes(recent));
    await assert.rejects(store.get(old));
  });
});

await test("a key does not depend on the order an object's fields were written in", () => {
  assert.equal(digest("action", { b: 1, a: [{ y: "1", x: true }] }), digest("action", { a: [{ x: true, y: "1" }], b: 1 }));
  assert.notEqual(digest("action", { a: 1 }), digest("blob", { a: 1 }));
});

await test("a store is collected on its own at most once a day", async () => {
  await withStore(async (store) => {
    const limits = { maxBytes: 1, maxAgeMilliseconds: 0 };
    await store.put("kept a while");
    assert.notEqual(await store.collectIfDue(limits), undefined);
    assert.equal(await store.collectIfDue(limits), undefined);
    const dayAndMore = 25 * 60 * 60;
    const then = Date.now() / 1000 - dayAndMore;
    await utimes(path.join(store.root, "collected"), then, then);
    assert.notEqual(await store.collectIfDue(limits), undefined);
  });
});

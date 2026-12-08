import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { Engine } from "#vesta/engine.ts";
import { Store } from "#vesta/store.ts";
import assert from "node:assert/strict";
import { digest } from "#vesta/hash.ts";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const withStore = async (body: (store: Store) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "vesta-test-"));
  const store = await Store.open(root);
  try {
    await body(store);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
};

// A two-step build: `normalize` drops whitespace from its input, `shout` upper-cases what normalize produced.
const twoSteps = async (engine: Engine, store: Store, text: string, runs: string[]): Promise<string> => {
  const source = await store.put(text);
  const normalized = await engine.run({ kind: "normalize", label: "normalize", tool: "t1", args: {}, inputs: { source }, run: async (inputs) => {
    await Promise.resolve();
    runs.push("normalize");
    return { text: String(inputs.get("source")).replaceAll(/\s/gu, "") };
  } });
  const shouted = await engine.run({ kind: "shout", label: "shout", tool: "t1", args: {}, inputs: { text: normalized.text ?? "" }, run: async (inputs) => {
    await Promise.resolve();
    runs.push("shout");
    return { text: String(inputs.get("text")).toUpperCase() };
  } });
  return store.text(shouted.text ?? "");
};

await test("an action whose output is unchanged leaves its dependents cached, and an unchanged build runs nothing", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    assert.equal(await twoSteps(new Engine(store, { check: false, previous: [] }), store, "a b", runs), "AB");
    assert.deepEqual(runs.splice(0), ["normalize", "shout"]);
    assert.equal(await twoSteps(new Engine(store, { check: false, previous: [] }), store, "a b", runs), "AB");
    assert.deepEqual(runs.splice(0), []);
    const engine = new Engine(store, { check: false, previous: [] });
    assert.equal(await twoSteps(engine, store, "a  b\n", runs), "AB");
    assert.deepEqual(runs.splice(0), ["normalize"]);
    assert.deepEqual(engine.trace.map((entry) => [entry.label, entry.cached]), [["normalize", false], ["shout", true]]);
  });
});

await test("a rebuilt action reports the input that changed since the previous build", async () => {
  await withStore(async (store) => {
    const first = new Engine(store, { check: false, previous: [] });
    await twoSteps(first, store, "a", []);
    const second = new Engine(store, { check: false, previous: first.trace });
    await twoSteps(second, store, "b", []);
    const reasons = new Map(second.trace.map((entry) => [entry.label, entry.reason]));
    assert.match(reasons.get("normalize") ?? "", /^input source [\da-f]{12} -> [\da-f]{12}$/u);
    assert.match(reasons.get("shout") ?? "", /^input text /u);
  });
});

await test("--check re-runs cached actions and rejects one whose output changed", async () => {
  await withStore(async (store) => {
    const counter = { value: 0 };
    const action = { kind: "clock", label: "clock", tool: "t1", args: { n: 1 }, inputs: {}, run: async (): Promise<Record<string, string>> => {
      await Promise.resolve();
      counter.value += 1;
      return { out: String(counter.value) };
    } };
    await new Engine(store, { check: false, previous: [] }).run(action);
    await assert.rejects(new Engine(store, { check: true, previous: [] }).run(action), /clock is not reproducible: output out differs/u);
  });
});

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

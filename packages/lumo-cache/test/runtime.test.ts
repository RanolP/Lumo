import type { Answer, Query } from "liblumoc/query";
import { mkdtemp, rm } from "node:fs/promises";
import { type AsyncQuery, Runtime } from "#cache/runtime.ts";
import { Store } from "#cache/store.ts";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const withStore = async (body: (store: Store, root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lumo-runtime-"));
  const store = await Store.open(root);
  try {
    await body(store, root);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
};

const text = { encode: (value: string): string => value, decode: (value: string): string => value };

// A query that upper-cases its key, noting each run.
const shout = (key: string, runs: string[]): Query<string> => ({ kind: "shout", key, ...text, compute: (): string => { runs.push(key); return key.toUpperCase(); } });

await test("a query's value is kept for every process, by kind, tool and key", async () => {
  await withStore(async (store, root) => {
    const runs: string[] = [];
    assert.equal(new Runtime(store, "tool-1").run(shout("a", runs)), "A");
    const other = await Store.open(root);
    const runtime = new Runtime(other, "tool-1");
    assert.equal(runtime.run(shout("a", runs)), "A");
    assert.equal(runtime.run(shout("a", runs)), "A");
    assert.equal(new Runtime(other, "tool-2").run(shout("a", runs)), "A");
    assert.deepEqual(runs, ["a", "a"]);
    assert.deepEqual(runtime.statistics(), { shout: { hits: 2, misses: 0 } });
    other.close();
  });
});

// A query that asks whether a name is taken, the way the optimizer's decoder asks whether a name is a global.
const fresh = (runs: string[]): Query<string> => ({ kind: "fresh", key: "x", ...text, compute: (ask): string => { runs.push("fresh"); return ask({ kind: "taken", key: "x" }) === "yes" ? "x1" : "x"; } });
const taking = (taken: ReadonlySet<string>): Answer => (question) => (taken.has(question.key) ? "yes" : "no");

await test("a kept value is given back only while every question it asked has the same answer", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const runtime = new Runtime(store, "tool");
    assert.equal(runtime.run(fresh(runs), taking(new Set())), "x");
    assert.equal(new Runtime(store, "tool").run(fresh(runs), taking(new Set(["y"]))), "x");
    assert.equal(new Runtime(store, "tool").run(fresh(runs), taking(new Set(["x"]))), "x1");
    assert.equal(runtime.run(fresh(runs), taking(new Set(["x"]))), "x1");
    assert.deepEqual(runs, ["fresh", "fresh"]);
  });
});

await test("the memory layer keeps only the most recent values within its limit, and the store keeps all", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const runtime = new Runtime(store, "tool", { memory: 4 });
    for (const key of ["aaa", "bbb", "aaa", "bbb"]) { runtime.run(shout(key, runs)); }
    assert.deepEqual(runs, ["aaa", "bbb"]);
  });
});

// A two-step build: normalize drops whitespace from a blob, shout upper-cases the blob normalize produced.
const blobStep = (store: Store, step: { readonly kind: string; readonly input: string; readonly change: (value: string) => string }, runs: string[]): AsyncQuery<string> => ({
  kind: step.kind, label: step.kind, key: JSON.stringify({ input: step.input }), ...text, references: (value) => [value],
  compute: async (): Promise<string> => { runs.push(step.kind); return store.put(step.change(await store.text(step.input))); },
});
const twoSteps = async (runtime: Runtime, store: Store, source: string, runs: string[]): Promise<string> => {
  const input = await store.put(source);
  const normalized = await runtime.runAsync(blobStep(store, { kind: "normalize", input, change: (value) => value.replaceAll(/\s/gu, "") }, runs));
  const shouted = await runtime.runAsync(blobStep(store, { kind: "shout", input: normalized, change: (value) => value.toUpperCase() }, runs));
  return store.text(shouted);
};

await test("a query whose value is unchanged leaves the queries after it kept, and says why one ran again", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const first = new Runtime(store, "tool");
    assert.equal(await twoSteps(first, store, "a b", runs), "AB");
    assert.equal(await twoSteps(new Runtime(store, "tool"), store, "a b", runs), "AB");
    assert.deepEqual(runs.splice(0), ["normalize", "shout"]);
    const runtime = new Runtime(store, "tool", { previous: first.trace });
    assert.equal(await twoSteps(runtime, store, "a  b\n", runs), "AB");
    assert.deepEqual(runs, ["normalize"]);
    assert.deepEqual(runtime.trace.map((entry) => [entry.label, entry.cached]), [["normalize", false], ["shout", true]]);
    assert.match(runtime.trace[0]?.reason ?? "", /^input "[\da-f]{64}" -> "[\da-f]{64}"$/u);
  });
});

await test("--check computes kept queries again and rejects one whose value changed", async () => {
  await withStore(async (store) => {
    const counter = { value: 0 };
    const clock: AsyncQuery<string> = { kind: "clock", label: "clock", key: "{}", ...text, compute: async (): Promise<string> => { await Promise.resolve(); counter.value += 1; return String(counter.value); } };
    await new Runtime(store, "tool").runAsync(clock);
    await assert.rejects(new Runtime(store, "tool", { check: true }).runAsync(clock), /clock is not reproducible/u);
  });
});

await test("a kept value whose referenced blob is gone is computed again", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const query = blobStep(store, { kind: "copy", input: await store.put("x"), change: (value) => `${value}!` }, runs);
    const hash = await new Runtime(store, "tool").runAsync(query);
    await rm(store.blobPath(hash));
    assert.equal(await store.text(await new Runtime(store, "tool").runAsync(query)), "x!");
    assert.deepEqual(runs, ["copy", "copy"]);
  });
});

await test("a query asked twice at once computes once", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const runtime = new Runtime(store, "tool");
    const query = blobStep(store, { kind: "once", input: await store.put("y"), change: (value) => value }, runs);
    await Promise.all([runtime.runAsync(query), runtime.runAsync(query)]);
    assert.deepEqual(runs, ["once"]);
  });
});

await test("an asynchronous query gives the value it computed, and a kept one decodes it once", async () => {
  await withStore(async (store) => {
    const value = { text: "x" };
    const boxed: AsyncQuery<{ readonly text: string }> = { kind: "box", key: "x", encode: (item) => item.text, decode: (written) => ({ text: written }), compute: async () => { await Promise.resolve(); return value; } };
    assert.equal(await new Runtime(store, "tool").runAsync(boxed), value);
    const later = new Runtime(store, "tool");
    const [first, second] = await Promise.all([later.runAsync(boxed), later.runAsync(boxed)]);
    assert.deepEqual(first, value);
    assert.equal(first, second);
  });
});

await test("a query without an encoding is kept in memory only, the same object while it is kept", async () => {
  await withStore(async (store) => {
    const runs: string[] = [];
    const boxed = (key: string): Query<{ readonly key: string }> => ({ kind: "boxed", key, compute: () => { runs.push(key); return { key }; } });
    const runtime = new Runtime(store, "tool-1");
    const first = runtime.run(boxed("a"));
    assert.equal(runtime.run(boxed("a")), first);
    assert.notEqual(new Runtime(store, "tool-1").run(boxed("a")), first);
    assert.deepEqual(runs, ["a", "a"]);
  });
});

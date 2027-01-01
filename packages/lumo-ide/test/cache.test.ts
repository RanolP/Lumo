import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { Runtime } from "lumo-cache/src/runtime.ts";
import { Store } from "lumo-cache/src/store.ts";
import { Workspace } from "#ide/project.ts";
import assert from "node:assert/strict";
import { checkFile } from "#ide/check.ts";
import os from "node:os";
import path from "node:path";
import { syntaxOf } from "#ide/syntax.ts";
import { test } from "node:test";

const source = "fn f(a: i32, b: i32): i32 = a\nfn main(): i32 = f(1, 2)\n";

interface Fresh { readonly caches: { readonly compile: Runtime; readonly lint: Runtime }; readonly misses: () => readonly number[] }

// A package of one file with the source, and a store beside it, on which fresh gives new runtimes, as a new process would
// Make, with their misses.
const scratch = async (): Promise<{ readonly file: string; readonly fresh: () => Fresh; readonly done: () => Promise<void> }> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-ide-cache-"));
  const file = path.join(directory, "main.lumo");
  await writeFile(file, source);
  const store = await Store.open(path.join(directory, "store"));
  const fresh = (): Fresh => {
    const compile = new Runtime(store, "compiler");
    const lint = new Runtime(store, "rules");
    const counts = (): Readonly<Record<string, { readonly misses: number } | undefined>> => ({ ...compile.statistics(), ...lint.statistics() });
    return { caches: { compile, lint }, misses: () => ["lumo.lower", "lumo.check", "lint.typed"].map((kind) => counts()[kind]?.misses ?? -1) };
  };
  return { file, fresh, done: async (): Promise<void> => {
    store.close();
    await rm(directory, { recursive: true, force: true });
  } };
};

await test("a second check takes every module, function and typed finding from the cache, and finds the same", async () => {
  const { file, fresh, done } = await scratch();
  try {
    const cold = await checkFile(new Workspace(), file, fresh().caches);
    const second = fresh();
    const warm = await checkFile(new Workspace(), file, second.caches);
    assert.deepEqual(warm.typed, cold.typed);
    assert.equal(warm.typed.get(file)?.[0]?.code, "unused-binding");
    assert.deepEqual(second.misses(), [0, 0, 0]);
  } finally {
    await done();
  }
});

await test("the typed rules' trees of a file are the ones the syntax pass is given after the check", async () => {
  const { file, fresh, done } = await scratch();
  try {
    const { caches } = fresh();
    await checkFile(new Workspace(), file, caches);
    const built = syntaxOf(source, caches.lint);
    assert.equal(syntaxOf(source, caches.lint), built);
    assert.deepEqual(caches.lint.statistics()["lumo.syntax"], { hits: 2, misses: 1 });
  } finally {
    await done();
  }
});

await test("what the compiler throws is one diagnostic that says whose mistake it is", async () => {
  const { file, fresh, done } = await scratch();
  try {
    const { caches } = fresh();
    const broken = { hash: caches.compile.hash, run: (): never => { throw new Error("internal error: no such fn"); } };
    const { diagnostics, typed } = await checkFile(new Workspace(), file, { compile: broken, lint: caches.lint });
    assert.deepEqual(diagnostics, [{ path: file, range: { start: 0, end: 0 }, severity: "error", message: "a bug in the Lumo compiler, not in this file: internal error: no such fn", source: "lumo" }]);
    assert.equal(typed.size, 0);
  } finally {
    await done();
  }
});

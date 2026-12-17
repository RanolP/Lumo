import { ModuleError, linkLmir } from "#src/link.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const coreModule = { name: "core", package: "core", source: core };
const util = { name: "demo.util", package: "demo", source: "fn twice(x: i32): i32 = {\n  x + x\n}\nfn three(): i32 = 3\n" };
const root = { name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util.twice(util.three())\n" };

interface Counted { readonly cache: CompileCache; readonly misses: () => readonly string[]; readonly reset: () => void }

// A cache in memory that remembers which keys it did not have, in order.
const memoryCache = (): Counted => {
  const values = new Map<string, string>();
  let missed: string[] = [];
  const cache: CompileCache = {
    hash: (text) => createHash("sha256").update(text).digest("hex"),
    get: (kind, key) => {
      const value = values.get(`${kind}:${key}`);
      if (value === undefined) { missed.push(key); }
      return value;
    },
    set: (kind, key, value) => { values.set(`${kind}:${key}`, value); },
  };
  return { cache, misses: (): readonly string[] => missed, reset: (): void => { missed = []; } };
};

await test("a cached link gives the same program as an uncached one, and a second link computes nothing", () => {
  const { cache, misses, reset } = memoryCache();
  const modules = [root, util, coreModule];
  const plain = linkLmir(modules, "demo");
  assert.deepEqual(linkLmir(modules, "demo", { cache }), plain);
  assert.equal(misses().length, modules.length);
  reset();
  assert.deepEqual(linkLmir(modules, "demo", { cache }), plain);
  assert.deepEqual(misses(), []);
});

await test("a body edit leaves the modules importing it cached, even one that moves the lines after it", () => {
  const { cache, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { cache });
  reset();
  for (const source of [util.source.replace("x + x", "x * 2"), util.source.replace("x + x\n", "x + x\n\n")]) {
    reset();
    const edited = { ...util, source };
    assert.deepEqual(linkLmir([root, edited, coreModule], "demo", { cache }), linkLmir([root, edited, coreModule], "demo"));
    assert.equal(misses().length, 1);
  }
});

await test("an edit to a module's interface computes the modules importing it again", () => {
  const { cache, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { cache });
  reset();
  const edited = { ...util, source: util.source.replace("fn three(): i32 = 3", "fn three(): i32 = 3\nfn four(): i32 = 4") };
  assert.deepEqual(linkLmir([root, edited, coreModule], "demo", { cache }), linkLmir([root, edited, coreModule], "demo"));
  assert.deepEqual(misses().length, [util, root].length);
});

await test("another package that links the same core reads core from the cache", () => {
  const { cache, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { cache });
  reset();
  const other = { name: "other", package: "other", source: "fn main(): i32 = 1\n" };
  assert.deepEqual(linkLmir([other, coreModule], "other", { cache }), linkLmir([other, coreModule], "other"));
  assert.equal(misses().length, 1);
});

const fails = (error: unknown): boolean => error instanceof ModuleError && error.module === "demo.util" && /^1:25: unknown name y$/u.test(error.message);

await test("a module's type error is cached and thrown again from the cache, in the same module and place", () => {
  const { cache, misses, reset } = memoryCache();
  const broken = { ...util, source: "fn twice(x: i32): i32 = y\nfn three(): i32 = 3\n" };
  assert.throws(() => linkLmir([root, broken, coreModule], "demo", { cache }), fails);
  reset();
  assert.throws(() => linkLmir([root, broken, coreModule], "demo", { cache }), fails);
  assert.deepEqual(misses(), []);
});

await test("observed modules are elaborated even when their lowering is cached", () => {
  const { cache } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { cache });
  const seen: string[] = [];
  linkLmir([root, util, coreModule], "demo", { cache, observe: (name) => { seen.push(name); }, observes: (name) => name.startsWith("demo") });
  assert.deepEqual(seen.toSorted(), ["demo", "demo.util"]);
});

await test("observes gets each module's key, the same while the module and what it reads are, and a module it declines is not seen", () => {
  const { cache } = memoryCache();
  const keys = (): ReadonlyMap<string, string | undefined> => {
    const found = new Map<string, string | undefined>();
    const seen: string[] = [];
    linkLmir([root, util, coreModule], "demo", { cache, observe: (name) => { seen.push(name); }, observes: (name, key) => { found.set(name, key); return false; } });
    assert.deepEqual(seen, []);
    return found;
  };
  const first = keys();
  assert.equal(typeof first.get("demo"), "string");
  assert.deepEqual(keys(), first);
});

interface Source { readonly name: string; readonly package: string; readonly source: string }
// The LMIR declarations of the module demo, in a link of modules.
const ownDeclarations = (modules: readonly Readonly<Source>[]): unknown => linkLmir(modules, "demo").declarations.filter((declaration) => declaration.name.startsWith("_L4demo4"));
const moved = (module: Readonly<Source>): Source => ({ ...module, source: `\n\n\n${module.source}` });

await test("a module's LMIR does not change when the modules it imports move their lines", () => {
  const maker = { name: "demo.maker", package: "demo", source: "fn make(v: i32): box fn () -> i32 = fn (): i32 = v\n" };
  const user = { name: "demo", package: "demo", source: "import demo.maker\nfn main(): i32 = {\n  let f = maker.make(1);\n  f()\n}\n" };
  const expected = ownDeclarations([user, maker, coreModule]);
  assert.deepEqual(ownDeclarations([user, moved(maker), coreModule]), expected);
  assert.deepEqual(ownDeclarations([user, maker, moved(coreModule)]), expected);
});

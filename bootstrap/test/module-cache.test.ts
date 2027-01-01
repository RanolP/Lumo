import { ModuleError } from "#src/link.ts";
import type { Queries } from "#src/query.ts";
import assert from "node:assert/strict";
import { computing } from "#src/query.ts";
import { counted } from "./counted-queries.ts";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const coreModule = { name: "core", package: "core", source: core };
const util = { name: "demo.util", package: "demo", source: "fn twice(x: i32): i32 = {\n  x + x\n}\nfn three(): i32 = 3\n" };
const root = { name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util.twice(util.three())\n" };

// The handler, and the keys of the modules whose lowering computed since the last reset.
const memoryCache = (): { readonly queries: Queries; readonly misses: () => readonly string[]; readonly reset: () => void } => {
  const { queries, ran, reset } = counted();
  return { queries, misses: (): readonly string[] => ran("lumo.lower"), reset };
};

await test("a cached link gives the same program as an uncached one, and a second link computes nothing", () => {
  const { queries, misses, reset } = memoryCache();
  const modules = [root, util, coreModule];
  const plain = linkLmir(modules, "demo", { queries: computing });
  assert.deepEqual(linkLmir(modules, "demo", { queries }), plain);
  assert.equal(misses().length, modules.length);
  reset();
  assert.deepEqual(linkLmir(modules, "demo", { queries }), plain);
  assert.deepEqual(misses(), []);
});

await test("a body edit leaves the modules importing it cached, even one that moves the lines after it", () => {
  const { queries, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { queries });
  reset();
  for (const source of [util.source.replace("x + x", "x + x + x"), util.source.replace("x + x\n", "x + x\n\n")]) {
    reset();
    const edited = { ...util, source };
    assert.deepEqual(linkLmir([root, edited, coreModule], "demo", { queries }), linkLmir([root, edited, coreModule], "demo", { queries: computing }));
    assert.equal(misses().length, 1);
  }
});

await test("an edit to a module's interface computes the modules importing it again", () => {
  const { queries, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { queries });
  reset();
  const edited = { ...util, source: util.source.replace("fn three(): i32 = 3", "fn three(): i32 = 3\nfn four(): i32 = 4") };
  assert.deepEqual(linkLmir([root, edited, coreModule], "demo", { queries }), linkLmir([root, edited, coreModule], "demo", { queries: computing }));
  assert.deepEqual(misses().length, [util, root].length);
});

await test("another package that links the same core reads core from the cache", () => {
  const { queries, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { queries });
  reset();
  const other = { name: "other", package: "other", source: "fn main(): i32 = 1\n" };
  assert.deepEqual(linkLmir([other, coreModule], "other", { queries }), linkLmir([other, coreModule], "other", { queries: computing }));
  assert.equal(misses().length, 1);
});

const fails = (error: unknown): boolean => error instanceof ModuleError && error.module === "demo.util" && /^1:25: unknown name y$/u.test(error.message);

await test("a module's type error is cached and thrown again from the cache, in the same module and place", () => {
  const { queries, misses, reset } = memoryCache();
  const broken = { ...util, source: "fn twice(x: i32): i32 = y\nfn three(): i32 = 3\n" };
  assert.throws(() => linkLmir([root, broken, coreModule], "demo", { queries }), fails);
  reset();
  assert.throws(() => linkLmir([root, broken, coreModule], "demo", { queries }), fails);
  assert.deepEqual(misses(), []);
});

await test("observe can force a module's elaboration even when its lowering is kept", () => {
  const { queries, misses, reset } = memoryCache();
  linkLmir([root, util, coreModule], "demo", { queries });
  reset();
  const seen: string[] = [];
  linkLmir([root, util, coreModule], "demo", { queries, observe: (name, _key, elaborated) => { if (name.startsWith("demo")) { seen.push(elaborated().kind); } } });
  assert.deepEqual(seen, ["module", "module"]);
  assert.deepEqual(misses(), []);
});

await test("observe meets each module with its key, the same while the module and what it reads are", () => {
  const { queries } = memoryCache();
  const keys = (): ReadonlyMap<string, string> => {
    const found = new Map<string, string>();
    linkLmir([root, util, coreModule], "demo", { queries, observe: (name, key) => { found.set(name, key); } });
    return found;
  };
  const first = keys();
  assert.deepEqual([...first.keys()].toSorted(), ["core", "demo", "demo.util"]);
  assert.deepEqual(keys(), first);
});

interface Source { readonly name: string; readonly package: string; readonly source: string }
// The LMIR declarations of the module demo, in a link of modules.
const ownDeclarations = (modules: readonly Readonly<Source>[]): unknown => linkLmir(modules, "demo", { queries: computing }).declarations.filter((declaration) => declaration.name.startsWith("_L4demo4"));
const moved = (module: Readonly<Source>): Source => ({ ...module, source: `\n\n\n${module.source}` });

await test("a module's LMIR does not change when the modules it imports move their lines", () => {
  const maker = { name: "demo.maker", package: "demo", source: "fn make(v: i32): box fn () -> i32 = fn (): i32 = v\n" };
  const user = { name: "demo", package: "demo", source: "import demo.maker\nfn main(): i32 = {\n  let f = maker.make(1);\n  f()\n}\n" };
  const expected = ownDeclarations([user, maker, coreModule]);
  assert.deepEqual(ownDeclarations([user, moved(maker), coreModule]), expected);
  assert.deepEqual(ownDeclarations([user, maker, moved(coreModule)]), expected);
});

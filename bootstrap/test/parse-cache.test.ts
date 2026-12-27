import { absoluteLocs, locating } from "#src/lumo/anchors.ts";
import { readFile, readdir } from "node:fs/promises";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import assert from "node:assert/strict";
import { chunksOf } from "#src/lumo/chunks.ts";
import { computing } from "#src/query.ts";
import { counted } from "./counted-queries.ts";
import { parse } from "#src/lumo/parse.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";
import { test } from "node:test";

const anchorWidth = 16;

// The texts of the parse queries that computed.
const texts = (keys: readonly string[]): readonly string[] => keys.map((key) => key.slice(key.indexOf("\n") + 1));

await test("a module splits into its declarations, an attribute with the declaration under it and a comment with the one above", () => {
  const source = "import demo.util\n\n// Adds.\n#[inline]\nfn add(x: i32): i32 = x\n  + 1\nenum E { .a }\n";
  const chunks = chunksOf(source);
  assert.deepEqual(chunks.map((chunk) => chunk.text), ["import demo.util\n\n// Adds.\n", "#[inline]\nfn add(x: i32): i32 = x\n  + 1\n", "enum E { .a }\n"]);
  assert.deepEqual(chunks.map((chunk) => ({ line: chunk.line })), [{ line: 1 }, { line: 4 }, { line: 7 }]);
  assert.equal(chunks.map((chunk) => chunk.text).join(""), source);
  assert.ok(chunks.every((chunk) => chunk.anchor.length === anchorWidth));
});

await test("declarations with the same first line get distinct anchors, and an attribute does not name a declaration", () => {
  const [first, second] = chunksOf("fn f() = ()\nfn f() = ()\n");
  assert.notEqual(first.anchor, second.anchor);
  const tests = chunksOf("#[test]\nfn a() = ()\n#[test]\nfn b() = ()\n");
  const added = chunksOf("#[test]\nfn z() = ()\n#[test]\nfn a() = ()\n#[test]\nfn b() = ()\n");
  assert.deepEqual(added.slice(1).map((chunk) => chunk.anchor), tests.map((chunk) => chunk.anchor));
});

await test("a kept parse is read back equal to a fresh one", () => {
  const { queries, ran } = counted();
  const source = "import demo.util\nfn main(): i32 = 1\n";
  parse(source, queries);
  assert.deepStrictEqual(parse(source, queries), parse(source, computing));
  assert.deepEqual(texts(ran("lumo.parse")), ["import demo.util\n", "fn main(): i32 = 1\n"]);
});

await test("an edit parses only the declaration it changes, and lines added above leave the others' locs as they were", () => {
  const { queries, ran, reset } = counted();
  const before = "fn a(): i32 = 1\nfn b(): i32 = c()\nfn c(): i32 = 3\n";
  const after = "fn a(): i32 =\n  1 + 1\nfn b(): i32 = c()\nfn c(): i32 = 3\n";
  const [, kept] = parse(before, queries).declarations;
  reset();
  const [, moved] = parse(after, queries).declarations;
  assert.deepEqual(texts(ran("lumo.parse")), ["fn a(): i32 =\n  1 + 1\n"]);
  assert.deepStrictEqual(moved, kept);
  assert.deepStrictEqual(absoluteLocs(moved, after).loc, { line: 3, column: 1 });
});

await test("a declaration that does not parse fails at its line in the module", () => {
  assert.throws(() => parse("fn a(): i32 = 1\n\nfn b(): i32 = )\n", computing), { name: "LumoSyntaxError", loc: { line: 3, column: 15 } });
});

await test("an error from an anchored declaration is located at its line in the module", () => {
  const source = "fn a(): i32 = 1\n\nfn b(): i32 = 2\n";
  const [, second] = parse(source, computing).declarations;
  assert.throws(() => locating(source, () => { throw new LumoSyntaxError(second.loc, "found"); }), { loc: { line: 3, column: 1 } });
});

interface Source { readonly file: string; readonly source: string }

const sourcesUnder = async (directory: string): Promise<readonly Source[]> => {
  const names = await readdir(directory, { recursive: true });
  return Promise.all(names.filter((name) => name.endsWith(".lumo")).map(async (name) => ({ file: name, source: await readFile(`${directory}/${name}`, "utf8") })));
};

// A module's tree parsed whole, or undefined when it does not parse.
const wholeOf = (source: string): unknown => {
  try { return readLumo(source); } catch { return undefined; }
};

// Every module in the repository parses by its declarations to the same tree as whole, once its lines count from the
// Module's first line.
await test("every module in the repository parses by its declarations as it parses whole", async () => {
  const roots = ["../../lib", "../examples", "fixtures", "../../packages/langue/src"].map((root) => decodeURIComponent(new URL(root, import.meta.url).pathname));
  const found = await Promise.all(roots.map(async (root) => {
    const sources = await sourcesUnder(root);
    return sources;
  }));
  const sources = found.flat();
  assert.ok(sources.length > 0);
  for (const { file, source } of sources.filter((each: Readonly<Source>) => wholeOf(each.source) !== undefined)) {
    assert.deepStrictEqual(absoluteLocs(parse(source, computing), source), wholeOf(source), file);
  }
});

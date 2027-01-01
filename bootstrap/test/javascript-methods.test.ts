import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { emitArtifacts } from "#src/target/javascript.ts";
import { executeFile } from "./reported.ts";
import { linkLumo } from "./linking.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";

const tsc = decodeURIComponent(new URL("../node_modules/.bin/tsc", import.meta.url).pathname);
const flags = ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "--allowImportingTsExtensions", "--allowJs", "false"];

// Enum and struct values with their types' methods, and what a host writes for them.
const source = `import core

enum Kind { .word, .space }

impl Kind {
  fn weight(self: Self): i64 = match self { Kind.word => 2, Kind.space => 1 };
  fn flip(self: Self): Self = match self { Kind.word => Kind.space, Kind.space => Kind.word };
}

struct Bag { size: i64, priv len: i64 }

impl Bag {
  fn new(size: i64): Self = Bag { size: size, len: 7 };
  fn len(self: Self): i64 = self.len;
  fn size(self: Self): i64 = 100;
  fn grow(mut self: Self) = { self.size = self.size + 1; };
}

enum Tree { .leaf, .node(Tree, i64, Tree) }

impl Tree {
  fn sum(self: Self): i64 = match self { Tree.leaf => 0, Tree.node(l, v, r) => l.sum() + v + r.sum() };
  fn top(self: Self): i64 = match self { Tree.leaf => 0, Tree.node(_, v, _) => v };
  fn put(self: Self, value: i64): Self = Tree.node(self, value, Tree.leaf);
}

struct Box[T] { value: T }

impl[T] Box[T] {
  fn get(self: Self): T = self.value;
  fn swap[U](self: Self, other: U): Box[U] = Box { value: other };
}

struct Holder { kinds: Box[Kind] }

fn wrap[T](value: T): Box[T] = Box { value: value }
fn unwrap(held: Box[Kind]): Kind = held.value
fn hold(held: Box[Kind]): Holder = Holder { kinds: held }
fn both(pair: (Kind, i64)): Kind = pair.0
fn apply(tree: Tree, f: fn(Tree) -> Tree): Tree = f(tree)
`;

const consumer = `import assert from "node:assert/strict";
import { Bag, Box, Kind, Tree, apply, both, hold, unwrap, wrap } from "./methods.mjs";

const word = Kind.flip({ space: {} });
assert.equal(word.weight(), 2n);
assert.equal(word.flip().flip().weight(), 2n);
assert.ok("word" in word);

const bag = Bag.new(3n);
assert.equal(bag.size, 3n);
assert.equal(bag.len(), 7n);
const [, grown] = Bag.grow(bag);
assert.equal(grown.size, 4n);

const tree = Tree.put({ leaf: {} }, 5n).put(6n);
assert.equal(tree.sum(), 11n);
assert.equal(Tree.sum({ node: { 0: { leaf: {} }, 1: 9n, 2: { leaf: {} } } }), 9n);
assert.equal(apply(tree, (given) => ({ node: { 0: given, 1: 1n, 2: { leaf: {} } } })).sum(), 12n);

const boxed = wrap(tree);
assert.equal(boxed.get().sum(), 11n);
assert.equal(boxed.swap(1).get(), 1);
// A generic class a host filled with plain data is copied, so what comes out has methods.
const loose = wrap<{ word: Record<string, never> }>({ word: {} });
assert.equal(unwrap(loose).weight(), 2n);
assert.equal(hold(loose).kinds.get().weight(), 2n);
assert.equal(Box.get(boxed).sum(), 11n);
assert.equal(both([{ space: {} }, 1n]).weight(), 1n);

let deep: Parameters<typeof Tree.top>[0] = { leaf: {} };
for (let depth = 0n; depth < 100_000n; depth += 1n) { deep = { node: { 0: deep, 1: depth, 2: { leaf: {} } } }; }
assert.equal(Tree.top(deep), 99_999n);

export const misused = (): void => {
  // @ts-expect-error a plain object has no methods
  ({ space: {} } as { space: Record<string, never> }).weight();
  // @ts-expect-error a field hides the method of its name
  bag.size();
  // @ts-expect-error a variant is told by its key, not its name
  console.log(word === "word");
};
`;

// The module's JavaScript, its TypeScript and its d.mts beside the consumer of them.
const emitted = async (): Promise<Readonly<Record<string, string>>> => {
  const program = linkLumo([{ name: "demo", package: "demo", source, scope: {} }, ...await readCoreModules()], "demo");
  const { module, declarations = "" } = emitArtifacts(program, { mode: "js:dts", root: "demo" });
  const typed = emitArtifacts(program, { mode: "ts", root: "demo" }).module;
  return { "package.json": '{"type":"module"}\n', "methods.mjs": module, "methods.d.mts": declarations, "typed.ts": typed, "consumer.mts": consumer };
};

await test("enum and struct values have their types' methods, whether the module or its host made them", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-methods-`);
  try {
    const files = await emitted();
    await Promise.all(Object.entries(files).map(async ([name, content]: readonly [string, string]) => { await writeFile(`${directory}/${name}`, content); }));
    const types = ["--types", decodeURIComponent(new URL("../node_modules/@types/node", import.meta.url).pathname)];
    await executeFile(tsc, [...flags, ...types, "typed.ts"], { cwd: directory });
    await executeFile(tsc, [...flags, ...types, "consumer.mts"], { cwd: directory });
    await executeFile(process.execPath, ["consumer.mts"], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

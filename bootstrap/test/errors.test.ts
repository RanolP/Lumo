// What is wrong with a program is a CompileError, at its place; anything else thrown is a mistake in code, and nothing
// Dresses it as the program's.
import { LtirTypeError, bug } from "#src/diagnostic.ts";
import { CompileError } from "#src/compile-error.ts";
import { InternalError } from "#src/internal-error.ts";
import assert from "node:assert/strict";
import { chunksOf } from "#src/lumo/chunks.ts";
import { linkLumo } from "#src/link.ts";
import { readCore } from "#src/core-files.ts";
import { remembering } from "#src/query.ts";
import { rendering } from "#src/lumo/anchors.ts";
import { test } from "node:test";

type ModuleSource = Parameters<typeof linkLumo>[0][number];

const core: ModuleSource = { name: "core", package: "core", source: await readCore() };
const demo = (source: string): ModuleSource => ({ name: "demo", package: "demo", source });
const caught = (step: () => unknown): unknown => {
  try { step(); } catch (error) { return error; }
  return assert.fail("nothing was thrown");
};
// The module an error is in, and the error.
const inModule = (error: unknown): readonly [unknown, unknown] => (error instanceof Error && "module" in error ? [error.module, error.cause] : assert.fail(String(error)));

await test("an import that names no module, or closes a cycle, is the program's error at the import", () => {
  const [module, unknown] = inModule(caught(() => linkLumo([demo("// One line.\nimport demo.nope\nfn main(): i32 = 1\n"), core], "demo")));
  assert.equal(module, "demo");
  assert.ok(unknown instanceof CompileError);
  assert.equal(unknown.message, "2:1: unknown module demo.nope");
  const util = { name: "demo.util", package: "demo", source: "import demo\nfn f(): i32 = 1\n" };
  const [first, cycle] = inModule(caught(() => linkLumo([demo("import core\nimport demo.util\nfn main(): i32 = 1\n"), util, core], "demo")));
  assert.equal(first, "demo");
  assert.ok(cycle instanceof CompileError);
  assert.equal(cycle.message, "2:1: import cycle: demo -> demo.util -> demo");
});

// Queries whose queries of one kind fail.
const failing = (kind: string, fail: () => never): ReturnType<typeof remembering> => {
  const queries = remembering();
  const run: typeof queries.run = (query, answer) => (query.kind === kind ? fail() : queries.run(query, answer));
  return { hash: queries.hash, run };
};

await test("an error without a place goes out as it is, from any step", () => {
  const error = new Error("the disk is full");
  for (const kind of ["lumo.parse", "lumo.lower", "lumo.check", "lumo.optimize", "lumo.ltir.loop"]) {
    assert.equal(caught(() => linkLumo([demo("fn main(): i32 = 1\n"), core], "demo", { queries: failing(kind, () => { throw error; }) })), error, kind);
  }
});

await test("what a checked program fails on later is the compiler's mistake, and says where it was met", () => {
  const error = new LtirTypeError({ line: 1, column: 18 }, "type mismatch");
  const found = caught(() => linkLumo([demo("fn main(): i32 = 1\n"), core], "demo", { queries: failing("lumo.ltir.loop", () => { throw error; }) }));
  assert.ok(found instanceof InternalError);
  assert.equal(found.message, "1:18: internal error: a checked program does not lower: type mismatch");
  const source = "fn f(): i32 = 1\n\nfn g(): i32 = 2\n";
  const anchor = chunksOf(source).at(1)?.anchor ?? "";
  const [module, cause] = inModule(caught(() => rendering(new Map([["demo", source]]), () => bug({ line: 1, column: 4, anchor: `demo ${anchor}` }, "no such fn"))));
  assert.equal(module, "demo");
  assert.ok(cause instanceof InternalError && !(cause instanceof CompileError));
  assert.equal(cause.message, "3:4: internal error: no such fn");
});

// Anchored locs (tooling.typ, 위치): what is computed from a declaration stays the same while lines move around it, and an
// Error leaves the compiler at its line in its module.
import { linkLmir, linkLumo } from "#src/link.ts";
import { ModuleError } from "#src/module-error.ts";
import type { Program } from "#src/syntax.ts";
import type { Queries } from "#src/query.ts";
import assert from "node:assert/strict";
import { computing } from "#src/query.ts";
import { counted } from "./counted-queries.ts";
import { optimize } from "#src/optimize/optimize.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const modules = (source: string): readonly { readonly name: string; readonly package: string; readonly source: string }[] => [{ name: "m", package: "m", source }, { name: "core", package: "core", source: core }];
const linked = (source: string, queries: Queries): Program => linkLmir(modules(source), "m", { queries });
const printed = (source: string, queries: Queries): string => print(optimize(linked(source, queries), queries));

await test("lines added above a function and an edit to its comment leave every function's optimization kept", () => {
  const { queries, ran, reset } = counted();
  const source = "fn double(x: i32): i32 = x + x\n// Twice one.\nfn main(): i32 = double(1)\n";
  const moved = "fn double(x: i32): i32 = x + x\n\n\n// Two, made by doubling one.\nfn main(): i32 = double(1)\n";
  printed(source, queries);
  assert.ok(ran("lumo.optimize").length > 0);
  reset();
  assert.equal(printed(moved, queries), printed(moved, computing));
  assert.deepEqual(ran("lumo.optimize"), []);
});

await test("an error in a declaration leaves linking at its line in its module", () => {
  const source = "fn double(x: i32): i32 = x + x\n\nfn main(): i32 = double(true)\n";
  assert.throws(() => linkLumo(modules(source), "m"), (error: unknown) => {
    assert.ok(error instanceof ModuleError);
    assert.equal(error.module, "m");
    assert.match(error.message, /^3:\d+: /u);
    return true;
  });
});

// The stages after optimization, a query for each function (tooling.typ, 질의 목록): an edit runs them again for the
// Functions whose optimized LMIR it changes, and no other.
import type { FunctionDeclaration, Program } from "#src/syntax.ts";
import assert from "node:assert/strict";
import { computing } from "#src/query.ts";
import { counted } from "./counted-queries.ts";
import { finishLmir } from "#src/finish.ts";
import { linkLmir } from "#src/link.ts";
import { optimize } from "#src/optimize/optimize.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toJson } from "#src/lumo/cache-json.ts";

const core = await readCore();
const linked = (source: string): Program => linkLmir([{ name: "m", package: "m", source }, { name: "core", package: "core", source: core }], "m", { queries: computing });

// Each function of the optimized program, as JSON, by name.
const optimizedFunctions = (program: Program): ReadonlyMap<string, string> => new Map(optimize(program, computing).declarations.filter((declaration): declaration is FunctionDeclaration => declaration.kind === "functionDeclaration").map((declaration) => [declaration.name, toJson(declaration)]));

// How many functions an edit changes the optimized LMIR of.
const changedFunctions = (before: Program, after: Program): number => {
  const [old, edited] = [optimizedFunctions(before), optimizedFunctions(after)];
  return [...edited].filter(([name, text]: readonly [string, string]) => old.get(name) !== text).length;
};

const stages = ["lumo.ltir.lower", "lumo.ltir.loop", "lumo.ltir.typed"] as const;

await test("each stage after optimization runs again only for the functions an edit changes, and gives what it gives fresh", () => {
  const before = linked("fn double(x: i32): i32 = x + x\nfn triple(x: i32): i32 = x + x + x\nfn main(): i32 = double(1)\n");
  const after = linked("fn double(x: i32): i32 = x + x\nfn triple(x: i32): i32 = x + (x + x)\nfn main(): i32 = double(1)\n");
  const { queries, ran, reset } = counted();
  const all = finishLmir(before, queries).declarations.filter((declaration) => declaration.kind === "functionDeclaration").length;
  reset();
  assert.equal(toJson(finishLmir(after, queries)), toJson(finishLmir(after, computing)));
  const changed = changedFunctions(before, after);
  assert.ok(changed > 0 && changed < all);
  for (const stage of stages) { assert.equal(ran(stage).length, changed, stage); }
});

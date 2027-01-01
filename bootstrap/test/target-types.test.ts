import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

// Types the target gives (lumo.typ 타겟이 정하는 타입): the associated types of implicit caps.
const core = await readCore();
const lower = (source: string, extra = ""): ReturnType<typeof toLtir> => toLtir(source, "lumo", { moduleName: "demo", core: `${core}${extra}` });
const run = async (source: string): Promise<unknown> => {
  const code = emit(lower(source), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};

await test("LTIR names a target's type by its cap, and only the target says what it is", () => {
  const program = lower("fn main(): i32 = Vec#{1, 2, 3}[0]\n");
  const printed = print(program);
  assert.match(printed, /_A5Array3Vec\[i32\]/u);
  assert.doesNotMatch(printed, /^type _A5Array3Vec|Region/mu);
  assert.match(emitC(program, { root: "demo" }), /LumoRegion \* field_0; size_t field_1;/u);
});

await test("a target's type is equal only to itself at the same arguments", () => {
  assert.throws(() => lower("fn f(v: Vec[i32]): Vec[i64] = v\nfn main(): i32 = 1\n"), /expected i64, got i32/u);
  assert.throws(() => lower("fn f(v: Vec[u8]): Bytes = v\nfn main(): i32 = 1\n"), /Bytes/u);
});

await test("a target's type has no fields or variants outside or inside core", () => {
  assert.throws(() => lower("fn f(b: Bytes): usize = b.start\nfn main(): i32 = 1\n"), /start/u);
  assert.throws(() => lower("fn main(): i32 = 1\n", "fn f(b: Bytes): usize = b.start\n"), /start/u);
});

await test("a module's own type or alias named Vec is its own, beside core's", async () => {
  assert.equal(await run("struct Vec { x: i32 }\nfn main(): i32 = Vec { x: 1 }.x\n"), 1);
  assert.equal(await run("type Vec = i32\nfn main(): i32 = { let v: Vec = 1; v }\n"), 1);
  assert.equal(await run("type Row = Vec[i32]\nfn first(row: Row): i32 = row[0]\nfn main(): i32 = first(Vec#{1, 2})\n"), 1);
});

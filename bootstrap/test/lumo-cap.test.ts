import type { TypedProgram } from "#src/typing/typed.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { linkLumo } from "#src/link.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();

const clock = "cap Clock { fn now(): i32; fn tick(by: i32); }\n";
// The host's clock reads `start` before any tick; main ticks by `step` and adds it, so the expected result differs from both.
const start = 38;
const step = 3;
const hostNow = 20;
const runWith = async (program: TypedProgram, capabilities: Readonly<Record<string, unknown>>, root: string): Promise<unknown> => {
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root }))}`);
  return module?.main(() => capabilities);
};

await test("a cap that main requires is implemented by the host, and operations run in order", async () => {
  const ticks: unknown[] = [];
  // The root module's Clock goes by its LTIR name, as every declaration does.
  const host = { _L4main5Clock: { now: (): number => start + ticks.length, tick: (_capabilities: unknown, by: unknown): readonly [] => { ticks.push(by); return []; } } };
  const program = toLtir(`${clock}fn later{Clock}(x: i32): i32 = { Clock.tick(x); Clock.now() + x }\nfn main{Clock}(): i32 = later(${step})\n`, "lumo", { core });
  assert.equal(await runWith(program, host, "main"), start + 1 + step);
  assert.deepEqual(ticks, [step]);
});

await test("performing an operation needs its cap in the enclosing function's effects", () => {
  assert.throws(() => toLtir(`${clock}fn main(): i32 = Clock.now()\n`, "lumo", { core }), /requires unnamed effect \{Clock\}/u);
  assert.throws(() => toLtir(`${clock}fn now{Clock}(): i32 = Clock.now()\nfn main(): i32 = now()\n`, "lumo", { core }), /requires unnamed effect \{Clock\}/u);
  assert.throws(() => toLtir(`${clock}fn main{Clock}(): i32 = Clock.later()\n`, "lumo", { core }), /unknown operation Clock\.later/u);
  assert.throws(() => toLtir(`${clock}fn main{Clock}(): i32 = { let f = Clock.now; 1 }\n`, "lumo", { core }), /performed by calling it/u);
});

await test("an imported module's cap is required as util.Clock and keeps its module-qualified LTIR name", async () => {
  const util = { name: "demo.util", package: "demo", source: `${clock}fn read{Clock}(): i32 = Clock.now() + 1\n` };
  const program = linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn main{util.Clock}(): i32 = util.read() + util.Clock.now()\n" }, util, { name: "core", package: "core", source: core }], "demo");
  assert.equal(await runWith(program, { _L4demo4util5Clock: { now: (): number => hostNow } }, "demo"), hostNow + 1 + hostNow);
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util.read()\n" }, util, { name: "core", package: "core", source: core }], "demo"), /requires unnamed effect \{Clock\}/u);
});

await test("on the C target each operation calls an extern function that code linked into the program defines", () => {
  const source = emitC(toLtir(`${clock}fn main{Clock}(): i32 = { Clock.tick(1); Clock.now() }\n`, "lumo", { core }), { root: "main" });
  assert.match(source, /^int32_t lumo_extern_Clock_now\(void\);$/mu);
  assert.match(source, /^void lumo_extern_Clock_tick\(int32_t\);$/mu);
});

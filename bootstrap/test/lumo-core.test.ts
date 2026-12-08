import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(source, "lumo", { moduleName: "demo", core }));
// Compiles a trivial program against core with extra declarations, to check what core itself may declare.
const misplaced = (extra: string) => (): unknown => toLtir("fn main(): i32 = 1\n", "lumo", { moduleName: "demo", core: `${core}${extra}` });
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};

await test("Bool and Ordering come from core's prelude, and core's functions through import core", async () => {
  assert.equal(await run("import core\nfn main(): Bool = core.and(Bool.true, core.not(Bool.false))\n"), "core#Bool.true");
  assert.equal(await run("import core\nfn main(): Ordering = core.reverse(Ordering.less)\n"), "core#Ordering.greater=1");
  const matched = "fn code(b: Bool): i32 = match b { Bool.false => 0, Bool.true => 1 }\nfn main(): i32 = code(Bool.true)\n";
  assert.equal(await run(matched), 1);
});

await test("a program keeps only the core declarations it reaches", () => {
  assert.doesNotMatch(lower("fn main(): i32 = 1\n"), /_L4core/u);
  const printed = lower("import core\nfn main(): Bool = core.not(Bool.true)\n");
  assert.match(printed, /^type _L4core4Bool = `core#Bool\.false` \| `core#Bool\.true`$/mu);
  assert.match(printed, /^fn _L4core3not /mu);
  assert.doesNotMatch(printed, /_L4core3and|_L4core8Ordering/u);
});

await test("a module's own declaration shadows a prelude type", async () => {
  assert.equal(await run("enum Bool { .no, .yes }\nfn main(): Bool = Bool.yes\n"), "demo#Bool.yes");
});

await test("core declares Trap and Add, which keep their names and stay out of signatures", () => {
  const printed = lower("fn main(): i32 = 1 + 2\n");
  assert.ok(printed.startsWith("cap Trap { `trap`: fn () -> return ! }\n\ncap Add[Self, R, O] { `trapping_add`: fn {Trap} (Self, R) -> return O }\n\n"));
  assert.throws(() => lower("import core\nfn f{core.Trap}() = ()\nfn main(): i32 = 1\n"), /cap Trap is implicit and is not written in effects/u);
  assert.throws(() => lower("import core\nfn main() = core.Trap.trap()\n"), /of an implicit cap is not yet performed directly/u);
});

await test("builtins attributes belong to core, each on its own kind of declaration", () => {
  assert.throws(() => lower("#[builtins.implicit]\ncap Clock { fn now(): i32 }\nfn main(): i32 = 1\n"), /1:1: attribute builtins\.implicit is for the core library/u);
  assert.throws(misplaced("#[builtins.trap]\ncap Stop { fn stop() }\n"), /unknown attribute builtins\.trap here/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.implicit] fn stop() }\n"), /unknown attribute builtins\.implicit here/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.trap] fn stop(): i32 }\n"), /a trap operation has no result/u);
  assert.throws(() => lower("#[builtins.implicit]\nfn main(): i32 = 1\n"), /only a cap or its operations take attributes/u);
});

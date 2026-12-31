import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCoreModules();

// The caps main is started with are the module's while it runs (lipir.typ 백엔드 JavaScript), but the host may start it again
// With others before it is done.
const source = "import core\ncap Host { fn again(): String; fn name(): String; }\nfn inner{Host}(): String = { let before = Host.name(); let again = Host.again(); core.concat(core.concat(before, again), Host.name()) }\nfn main{Host}(): String = inner()\n";
interface Host { readonly again: () => string; readonly name: () => string }

await test("a main started again while it runs keeps its own host's caps", async () => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  const start = (given: Host): string => String(module?.main(() => ({ _L4demo4Host: given })));
  const second: Host = { again: () => "", name: () => "b" };
  assert.equal(start({ again: () => start(second), name: () => "a" }), "abba");
  const failing: Host = { again: () => { throw new Error("stopped"); }, name: () => "a" };
  assert.throws(() => start(failing), /stopped/u);
  assert.equal(start({ again: () => { assert.throws(() => start(failing), /stopped/u); return ""; }, name: () => "a" }), "aa");
});

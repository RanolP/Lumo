import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCoreModules();

// The caps a host gives main are main's arguments (lipir.typ 백엔드 JavaScript): the host may start it again with others before
// It is done, and may call a function it was handed after that.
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

const keeping = "cap Host { fn first(): Bool; fn later(f: box fn () -> i32): (); }\nfn inner{Host}(n: i32): () = if n == 0 { Host.later(fn (): i32 = if Host.first() { 1 } else { 2 }) } else { inner(n - 1) }\nfn main{Host}(): () = inner(3)\n";

// A box fn as a host gets it: forcing the value gives the function, which takes its evidence.
type Kept = () => (evidence: () => readonly []) => unknown;

await test("a function the host keeps performs with the caps of the main that made it", async () => {
  const code = emit(toLtir(keeping, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  const kept: Kept[] = [];
  for (const first of [true, false]) {
    const later = (_capabilities: unknown, given: Kept): readonly [] => { kept.push(given); return []; };
    module?.main(() => ({ _L4demo4Host: { first: (): boolean => first, later } }));
  }
  assert.deepEqual(kept.map((given) => given()(() => [])), [1, 1 + 1]);
});

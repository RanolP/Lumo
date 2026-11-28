import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const runMain = async (source: string, moduleName: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", moduleName));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  if (module === undefined) {throw new Error("the emitted program does not export main");}
  return module.main(() => ({}));
};

const exampleSource = await readFile(new URL("../examples/enum-match.lumo", import.meta.url), "utf8");

await test("Lumo: examples/enum-match.lumo emits JS whose main returns the unit value", async () => {
  assert.deepEqual(await runMain(exampleSource, "enum-match"), []);
});

// The example's main returns (), since the C backend does not release a value main returns; this variant returns the enum itself.
await test("Lumo: the example's enum computation returns the variant it matches to", async () => {
  const source = exampleSource.replace("fn main() = {", "fn main(): Color = {").replace(/match apply\(next, Color.red\) \{[^}]*\}/u, "apply(next, Color.red)");
  assert.equal(await runMain(source, "enum-match"), "enum-match#Color.green");
});

await test("Lumo: a type error carries its line and column", () => {
  assert.throws(() => toLtir("enum C { .a }\nfn f(): C = ()\n", "lumo"), { message: /^2:13: /u });
});

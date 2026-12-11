import { readCore, readCoreModules } from "#src/core-files.ts";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { ltirInterface } from "#src/interface.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
// The libraries that ship with the toolchain, for examples that import a submodule such as core.collections.
const libraries = await readCoreModules();

type Dialect = "ltir" | "lmir" | "lumo";

const examples = new URL("../examples/", import.meta.url);
const files = await readdir(examples);
const dialectOf = (file: string): Dialect => {
  const extension = file.split(".").at(-1);
  if (extension === "ltir" || extension === "lmir" || extension === "lumo") {return extension;}
  throw new Error(`unknown example ${file}`);
};
const canonical = async (file: string): Promise<string> => {
  const source = await readFile(new URL(file, examples), "utf8");
  return print(toLtir(source, dialectOf(file), { core: libraries, moduleName: "m" }));
};
const interfaceTexts = (source: string): ReadonlyMap<string, string> => new Map(ltirInterface(toLtir(source, "lumo", { core })).map((entry) => [entry.name, entry.text]));

// Vesta keys caches on printed LTIR, so it must not depend on what the process compiled before.
await test("printed LTIR of every example is the same in any compile order and reads back to itself", async () => {
  const forward = await Promise.all(files.map(async (file) => {
    const text = await canonical(file);
    return text;
  }));
  const backward = await Promise.all(files.toReversed().map(async (file) => {
    const text = await canonical(file);
    return text;
  }));
  for (const [index, file] of files.entries()) {
    assert.equal(backward.at(-1 - index), forward[index], file);
    assert.equal(print(toLtir(forward[index], "ltir")), forward[index], file);
  }
});

await test("an edit inside a function body leaves the interface unchanged and a signature edit changes only its entry", () => {
  const base = interfaceTexts("enum Color { .red, .blue }\nfn pick(): Color = Color.red\nfn add1(a: i32): i32 = a + 1\nfn main(): i32 = add1(41)");
  const body = interfaceTexts("enum Color { .red, .blue }\nfn pick(): Color = Color.blue\nfn add1(a: i32): i32 = a + 2\nfn main(): i32 = add1(40)");
  const signature = interfaceTexts("enum Color { .red, .blue }\nfn pick(): Color = Color.red\nfn add1(a: i64): i64 = a + 1\nfn main(): i64 = add1(41)");
  assert.deepEqual(body, base);
  // The core impls a program reaches follow its integer types, so only the module's own entries are compared.
  assert.deepEqual([...base.keys()].filter((name) => !name.startsWith("_L4core") && signature.get(name) !== base.get(name)), ["_L4main4add1", "_L4main4main"]);
});

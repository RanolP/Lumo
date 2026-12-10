import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const fixture = async (name: string): Promise<string> => {
  const source = await readFile(new URL(`fixtures/capability-arguments/${name}.ltir`, import.meta.url), "utf8");
  return source;
};

await Promise.all((["ltir", "lmir"] satisfies readonly Parameters<typeof toLtir>[1][]).map(async (dialect) => {
  await Promise.all(["perform", "call", "captured", "generic", "instances"].map(async (name) => { await test(`${dialect}: ${name} retains explicit capability arguments and thunk captures`, async () => {
      const source = await fixture(name);
      assert.doesNotThrow(() => toLtir(source, dialect));
    }); }));
  await Promise.all(([
    ["local-function", /unknown capability 'log'/u],
    ["escape", /local to the scope.*cannot be the result of the with/u],
    ["call-value", /unknown capability variable 't'/u],
    ["perform-value", /unknown capability variable 't'/u],
    ["call-extra", /expects 0 named capability argument/u],
    ["perform-extra", /expects 0 named capability argument/u],
    // Passing one requirement twice at a site is an error (ltir.typ:61).
    ["call-duplicate", /capability argument 'Trap' is passed twice/u],
    ["perform-duplicate", /capability argument 'Trap' is passed twice/u],
    ["instance-mismatch", /capability 'a' has type IntAdd\[i64, i64, i64\], expected IntAdd\[i32, i32, i32\]/u],
  ] satisfies readonly (readonly [string, RegExp])[]).map(async ([name, error]: readonly [string, Readonly<RegExp>]) => { await test(`${dialect}: ${name} rejects an invalid capability argument or scope`, async () => {
      const source = await fixture(name);
      assert.throws(() => toLtir(source, dialect), error);
    }); }));
}));

await test("explicit call requirements survive LMIR lowering and reach TS runtime", async () => {
  const code = emit(toLtir(await fixture("call"), "lmir"));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  assert.notEqual(module, undefined);
  const expected = 42;
  assert.equal(module?.main(() => ({})), expected);
});

await test("explicit call and perform requirements use their instantiated capability identity at runtime", async () => {
  const source = await fixture("generic");
  const expected = 42;
  await Promise.all((["ltir", "lmir"] satisfies readonly Parameters<typeof toLtir>[1][]).map(async (dialect) => {
    const code = emit(toLtir(source, dialect));
    const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
    assert.equal(module?.main(() => ({})), expected);
  }));
});

await test("integer runtime entry preserves non-runtime named capability arguments", async () => {
  const source = `${await fixture("call")} cap External { \`value\`: fn (i32) -> return i32 }`;
  const withExternal = source.replace("fn main {IntAdd[i32, i32, i32], Trap}", "fn main {external: External, IntAdd[i32, i32, i32], Trap}").replace("invoke {a: IntAdd[i32, i32, i32], t: Trap}({`41`}: i32)", "let n = invoke {a: IntAdd[i32, i32, i32], t: Trap}({`41`}: i32) in perform external`value`(n)");
  const code = emit(toLtir(withExternal, "lmir"));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  assert.ok(module);
  const expected = 42;
  const external = { value: (_capabilities: unknown, value: number): number => value };
  assert.equal(Reflect.apply(module.main, undefined, [(): object => ({}), external]), expected);
});

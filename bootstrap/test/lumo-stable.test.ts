// A fn a condition mentions is the same value for the same input when it is stable, across modules too (lumo.typ,
// 증명에서의 fn).
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { remembering } from "#src/query.ts";
import { test } from "node:test";

const core = await readCore();
const link = (source: string, util: string, queries = remembering()): void => {
  const modules = [
    { name: "demo", package: "demo", source: `${source}\nfn main(): i32 = 1\n` },
    { name: "core", package: "core", source: core },
    { name: "demo.util", package: "demo", source: util },
  ];
  linkLmir(modules, "demo", { queries });
};
const unproved = (source: string, util: string, queries = remembering()): void => {
  assert.throws(() => { link(source, util, queries); }, /ensures is not established/u, source);
};

const same = "import demo.util\nfn f(x: u8): u8 ensures return === util.g(x) = util.g(x)";

await test("an imported stable fn is one value for one input", () => {
  link(same, "fn g(x: u8): u8 = if x > 0 { x - 1 } else { 0 }\n");
  link(same, "fn h(x: u8): u8 = x\nfn g(x: u8): u8 = h(x)\n");
  link("fn f(v: Vec[u8]): usize ensures return === v.len() = v.len()", "fn g(): u8 = 1\n");
});

await test("an imported fn with an effect is a new value each time", () => {
  unproved("import demo.util\nfn f{util.Clock}(): Bool ensures return = util.g() == util.g()", "cap Clock { fn now(): u64; }\nfn g{Clock}(): u64 = Clock.now()\n");
});

// Whether two calls on one value are one value: the question only stability answers.
const twice = "import demo.util\nfn f(v: Vec[u8]): Bool ensures return = util.g(v) == util.g(v)";

await test("an imported fn that reads memory is a new value each time", () => {
  link(twice, "fn g(v: Vec[u8]): u8 = 1\n");
  unproved(twice, "fn g(v: Vec[u8]): u8 = v[0]\n");
});

await test("an imported fn a with may change is a new value each time", () => {
  const util = "fn g(x: u8): u8 = x + 1\n";
  link(same, util);
  unproved(`${same}\nfn other(x: u8): u8 = { with IntAdd[u8, u8, u8] { fn trapping_add(left: u8, right: u8): u8 = 0; }; x + x }`, util);
});

await test("a callee that stops being stable proves its caller again", () => {
  const queries = remembering();
  link(twice, "fn h(v: Vec[u8]): u8 = 1\nfn g(v: Vec[u8]): u8 = h(v)\n", queries);
  // Only a body changes, so the caller's key tells the two apart by what is stable alone.
  unproved(twice, "fn h(v: Vec[u8]): u8 = v[0]\nfn g(v: Vec[u8]): u8 = h(v)\n", queries);
  link(twice, "fn h(v: Vec[u8]): u8 = 2\nfn g(v: Vec[u8]): u8 = h(v)\n", queries);
});

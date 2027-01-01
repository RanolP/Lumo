// The checks a contract's terms get (lumo.typ, 조건), in packages other than the root's.
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = { name: "core", package: "core", source: await readCore() };
// Stands in for the proof of #70, which would otherwise refuse every contract.
const unproved = (): void => {
  // Nothing is proved.
};

// The declarations of a program whose root imports a package with the ensures.
const linked = (ensures: string): readonly string[] => {
  const dep = { name: "dep", package: "dep", source: `fn id(x: Bool): Bool = x\nfn f(x: Bool): Bool ${ensures}= x\n` };
  const root = { name: "demo", package: "demo", source: "import dep\nfn main(): Bool = dep.f(Bool.true)\n" };
  return linkLmir([root, dep, core], "demo", { prove: unproved }).declarations.map((declaration) => declaration.name);
};

await test("another package's conditions are checked, and their checks stay out of the program", () => {
  assert.throws(() => linked("ensures { let g = id; g(x) } "), /only a global function name or a computation parameter is called directly/u);
  assert.deepEqual(linked("ensures id(x) "), linked(""));
  // A module checked before is checked again once it changes.
  assert.throws(() => linked("ensures { let h = id; h(x) } "), /only a global function name or a computation parameter is called directly/u);
});

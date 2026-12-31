import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { reported } from "./reported.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};

const skip = await zigAvailable() ? false : "zig is unavailable through mise; skipping the programs of fn values";

// Each program's main returns the number beside it on both targets, and leaves no object live on C.
const programs: readonly (readonly [string, string, string])[] = [
  ["loop", "1", "a function that hands its fn parameter on to itself loops"],
  ["allocates", "5", "a closure allocates"],
  ["calls-allocating", "1", "a closure calls a function that allocates"],
  ["named-allocates", "1", "a named function that allocates is passed by its name"],
  ["holds-vec", "3", "a fn value takes and returns a Vec whose layout its caller holds"],
  ["nested", "14", "a closure calls its own fn parameter, and a match calls one"],
  ["method-requirements", "23", "a call of a method hands over once what its type arguments make one"],
  ["with-impl-reads-changed", "2", "a clause written in a with reads the newest value of a name around it"],
];

await Promise.all(programs.map(async ([name, expected, says]) => {
  await test(`fn values on both targets: ${says}`, { skip }, async () => {
    const file = path.resolve(root, "test", "fixtures", "fn-values", `${name}.lumo`);
    const [javascript, compiled] = await Promise.all([reported("ts", file), reported("c", file, { LUMO_CHECK: "1" })]);
    assert.equal(javascript.stdout, `${expected}\n`);
    assert.equal(compiled.stdout, javascript.stdout);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  });
}));

// Without the loop, JavaScript takes a trampoline's bounce for each round.
await test("a self call that hands a fn parameter on is a jump, not a call", async () => {
  const source = await readFile(path.resolve(root, "test", "fixtures", "fn-values", "loop.lumo"), "utf8");
  const emitted = emitC(toLtir(source, "lumo", { moduleName: "loop", core: await readCoreModules() }), { root: "loop" });
  assert.match(emitted, /static int32_t lumo_fn__L4loop5times\w*\(/u);
  assert.doesNotMatch(emitted, /return lumo_fn__L4loop5times\w*\(/u);
});

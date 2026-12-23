import { mkdtemp, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { executeFile } from "./reported.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { toLtir } from "#src/compile.ts";

const tsc = new URL("../node_modules/.bin/tsc", import.meta.url).pathname;
const flags = ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "--allowImportingTsExtensions", "--allowJs", "false"];

const source = `struct Point { x: i32, y: i32 }
cap Log { fn log(message: String); }
cap Fail { fn! fail(message: String): !; }
fn logged{Log}(x: i32): i32 = { Log.log("logged"); x * 2 }
fn twice(x: i32): i32 = x + x
fn apply(f: box fn (i32) -> i32, x: i32): i32 = f(f(x))
fn adder(n: i32): box fn (i32) -> i32 = fn (x: i32): i32 = x + n
fn checked{Fail}(x: i32): i32 = match x < 0 { Bool.true => Fail.fail("negative"), Bool.false => x }
fn singleton[T](x: T): Vec[T] = Vec#{x}
fn first[T]{Raise[Missing]}(v: Vec[T]): T = v.get(0)
fn bytes(): Vec[u8] = Vec#{1u8, 2u8}
fn pushed[T](mut v: Vec[T], x: T): () = v.push(x)
impl Point {
  fn origin(): Point = Point { x: 0, y: 0 };
  fn sum(self: Point): i32 = self.x + self.y;
}
fn main(): () = ()
`;

// What a TypeScript host writes against the module, and the calls it may not make.
const consumer = `import assert from "node:assert/strict";
import { Point, adder, apply, bytes, checked, first, logged, pushed, singleton, twice } from "./exports.mjs";
const lines: string[] = [];
const log = { prefix: "> ", log(message: string) { lines.push(this.prefix + message); } };
assert.equal(logged.with({ Log: log }).run(4), 8);
assert.deepEqual(lines, ["> logged"]);
assert.equal(twice(3), 6);
assert.equal(apply((x) => x * 10, 2), 200);
assert.equal(adder(5)(10), 15);
assert.equal(Point.sum({ x: 3, y: 4 }), 7);
assert.deepEqual(Point.origin(), { x: 0, y: 0 });
const failing = checked.with({ Fail: { fail: (message) => { throw new Error(message); } } });
assert.equal(failing.run(7), 7);
assert.throws(() => failing.run(-1), /negative/u);
assert.throws(() => checked.with({ Fail: { fail: (() => {}) as () => never } }).run(-1), /a handler that cannot return did/u);
const taken = first.with({ "Raise[Missing]": { raise: () => { throw new Error("missing"); } } });
assert.equal(taken.run(singleton("a")), "a");
// A Region JavaScript's element type cannot name is an array, which reads and grows what Lumo made as bytes.
const [, grown] = pushed(bytes(), 3);
assert.equal(grown.len, 3);
assert.equal(taken.run(grown), 1);
export const misused = (): void => {
  // @ts-expect-error a function with handlers is called through with
  logged(1);
  // @ts-expect-error the handler is missing
  logged.with({});
  // @ts-expect-error a handler's operation takes a string
  logged.with({ Log: { log: (message: number) => message } });
};
`;

// Writes the module's three outputs and the consumer to a directory.
const write = async (directory: string): Promise<void> => {
  const core = await readCoreModules();
  const program = toLtir(source, "lumo", { core, moduleName: "exports" });
  const { module, declarations } = emitArtifacts(program, { root: "exports", mode: "js:dts" });
  const typed = emitArtifacts(program, { root: "exports", mode: "ts" }).module;
  await Promise.all([
    writeFile(`${directory}/package.json`, '{"type":"module"}\n'),
    writeFile(`${directory}/exports.mjs`, module),
    writeFile(`${directory}/exports.d.mts`, declarations ?? assert.fail("missing declarations")),
    writeFile(`${directory}/typed.ts`, typed),
    writeFile(`${directory}/consumer.mts`, consumer),
  ]);
};

await test("a Lumo module exports its functions under their declared names, with the caps a host gives under with", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-exports-`);
  try {
    await write(directory);
    const types = ["--types", new URL("../node_modules/@types/node", import.meta.url).pathname];
    await executeFile(tsc, [...flags, ...types, "typed.ts"], { cwd: directory });
    await executeFile(tsc, [...flags, ...types, "consumer.mts"], { cwd: directory });
    await executeFile(process.execPath, ["consumer.mts"], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

await test("a program written in LTIR by hand keeps every function under its name", () => {
  const { module } = emitArtifacts(toLtir("fn helper(): return () := return ()\nfn main(): return () := helper()\n", "ltir", {}), {});
  assert.match(module, / as "helper"/u);
});

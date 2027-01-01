import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { executeFile } from "./reported.ts";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { toLtir } from "./linking.ts";

const tsc = decodeURIComponent(new URL("../node_modules/.bin/tsc", import.meta.url).pathname);
const flags = ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "--allowImportingTsExtensions", "--allowJs", "false"];

const source = `struct Point { x: i32, y: i32 }
cap Log { fn log(message: String); }
cap Fail { fn! fail(message: String): !; }
struct Account { id: i32, priv balance: i32 }
struct Map { size: i32 }
fn logged{Log}(x: i32): i32 = { Log.log("logged"); x * 2 }
fn twice(x: i32): i32 = x + x
fn apply(f: box fn (i32) -> i32, x: i32): i32 = f(f(x))
fn adder(n: i32): box fn (i32) -> i32 = fn (x: i32): i32 = x + n
fn checked{Fail}(x: i32): i32 = match x < 0 { Bool.true => Fail.fail("negative"), Bool.false => x }
fn singleton[T](x: T): Vec[T] = Vec#{x}
fn first[T]{Raise[Missing]}(v: Vec[T]): T = v.get(0)
fn bytes(): Vec[u8] = Vec#{1u8, 2u8}
fn pushed[T](mut v: Vec[T], x: T): () = v.push(x)
fn opened(default: i32): Account = Account { id: default, balance: 0 }
fn id(account: Account): i32 = account.id
fn size(Map: Map): i32 = Map.size
impl Point {
  fn origin(): Point = Point { x: 0, y: 0 };
  fn sum(self: Point): i32 = self.x + self.y;
}
fn main(): () = ()
`;

// What a TypeScript host writes against the module, and the calls it may not make.
const consumer = `import assert from "node:assert/strict";
import type { Account, Log, exports_Map } from "./exports.mjs";
import { Point, adder, apply, bytes, checked, first, id, logged, opened, pushed, singleton, size, twice } from "./exports.mjs";
const lines: string[] = [];
const log: Log & { prefix: string } = { prefix: "> ", log(message) { lines.push(this.prefix + message); } };
assert.equal(logged.with({ Log: log }).run(4), 8);
assert.deepEqual(lines, ["> logged"]);
assert.equal(twice(3), 6);
assert.equal(apply((x) => x * 10, 2), 200);
assert.equal(adder(5)(10), 15);
assert.equal(Point.sum({ x: 3, y: 4 }), 7);
assert.deepEqual({ ...Point.origin() }, { x: 0, y: 0 });
// A value the module gives has its type's methods, and so does one it copied from what the host wrote.
assert.equal(Point.origin().sum(), 0);
const failing = checked.with({ Fail: { fail: (message) => { throw new Error(message); } } });
assert.equal(failing.run(7), 7);
assert.throws(() => failing.run(-1), /negative/u);
assert.throws(() => checked.with({ Fail: { fail: (() => {}) as () => never } }).run(-1), /a handler that cannot return did/u);
const taken = first.with({ "Raise[Missing]": { raise: () => { throw new Error("missing"); } } });
assert.equal(taken.run(singleton("a")), "a");
// A Vec is an array, which the caller's own stays apart from.
const numbers = [1, 2];
const [, grown] = pushed(numbers, 3);
assert.deepEqual([numbers, grown, bytes().map((byte) => byte * 2)], [[1, 2], [1, 2, 3], [2, 4]]);
numbers.push(4);
assert.deepEqual(grown, [1, 2, 3]);
assert.equal(taken.run(grown), 1);
assert.throws(() => { (grown as number[]).push(4); }, TypeError);
assert.throws(() => pushed([1, undefined], 3), /element 1 of an array is undefined/u);
const account: Account = opened(7);
assert.equal(id(account), 7);
const map: exports_Map = { size: 2 };
assert.equal(size(map), 2);
export const misused = (): void => {
  // @ts-expect-error a function with handlers is called through with
  logged(1);
  // @ts-expect-error the handler is missing
  logged.with({});
  // @ts-expect-error a handler's operation takes a string
  logged.with({ Log: { log: (message: number) => message } });
  // @ts-expect-error a priv field is not read outside its module
  console.log(opened(1).balance);
  // @ts-expect-error a type with a priv field is not written outside its module
  id({ id: 1 });
  // @ts-expect-error a Vec's array is not written outside Lumo
  bytes().push(4);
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

// Types and parameters go under the names the program wrote.
const named = async (path: string): Promise<void> => {
  const declarations = await readFile(path, "utf8");
  assert.match(declarations, /^export type Point = PointData & \{ "sum"\(\): number \};$/mu);
  assert.match(declarations, /^export type PointData = \{ x: number; y: number \};$/mu);
  assert.match(declarations, /^export declare const twice: \(\(x: number\) => number\);$/mu);
  assert.match(declarations, /"log"\(message: string\): void/u);
};

await test("a Lumo module exports its functions under their declared names, with the caps a host gives under with", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-exports-`);
  try {
    await write(directory);
    const types = ["--types", decodeURIComponent(new URL("../node_modules/@types/node", import.meta.url).pathname)];
    await executeFile(tsc, [...flags, ...types, "typed.ts"], { cwd: directory });
    await executeFile(tsc, [...flags, ...types, "consumer.mts"], { cwd: directory });
    await executeFile(process.execPath, ["consumer.mts"], { cwd: directory });
    await named(`${directory}/exports.d.mts`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

await test("a program written in LTIR by hand keeps every function under its name", () => {
  const { module } = emitArtifacts(toLtir("fn helper(): return () := return ()\nfn main(): return () := helper()\n", "ltir", {}), {});
  assert.match(module, / as "helper"/u);
});

await test("LTIR keeps a parameter's written name and a priv field's mark through its text", () => {
  const written = "type Pair = (`p#Pair.Pair`, `left`: i32, priv `right`: i32)\n\nfn first (%0`pair`: Pair): return i32 :=\n  return { 0 }\n";
  assert.equal(print(parse(written)), written);
});

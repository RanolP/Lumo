import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { executeFile } from "./reported.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { toLtir } from "./linking.ts";

// JavaScript's types for core's caps (lumo.typ Vec): a Vec is the array of its elements, however deep, and a Bytes a
// Uint8Array, while each stays the value it was whatever is pushed to another.
const tsc = decodeURIComponent(new URL("../node_modules/.bin/tsc", import.meta.url).pathname);
const nodeTypes = decodeURIComponent(new URL("../node_modules/@types/node", import.meta.url).pathname);
const flags = ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "--allowImportingTsExtensions", "--allowJs", "false", "--types", nodeTypes];

const source = `import core
struct Row { name: String, cells: Vec[Vec[i32]] }
cap Ask { fn ask(names: Vec[String]): Vec[String]; }
fn table(): Vec[Row] = Vec#{Row { name: "a", cells: Vec#{Vec#{1, 2}, Vec#{3}} }, Row { name: "b", cells: Vec.new() }}
fn sum(table: Vec[Vec[i32]]): i32 = rows(table, 0, 0)
fn rows(table: Vec[Vec[i32]], at: usize, total: i32): i32 = if at == table.len() { total } else { rows(table, at + 1, cells(table[at], 0, total)) }
fn cells(row: Vec[i32], at: usize, total: i32): i32 = if at == row.len() { total } else { cells(row, at + 1, total + row[at]) }
fn added(table: Vec[Vec[i32]], row: Vec[i32]): Vec[Vec[i32]] = { let mut more = table; more.push(row); more }
fn widened(table: Vec[Vec[i32]], x: i32): Vec[Vec[i32]] = { let mut more = table; let mut row = table[0]; row.push(x); more.set(0, row); more }
fn pushed(v: Vec[i32], x: i32): (Vec[i32], Vec[i32]) = { let mut w = v; w.push(x); (v, w) }
fn counted(n: usize): Vec[usize] = upto(Vec.new(), n)
fn upto(v: Vec[usize], n: usize): Vec[usize] = if v.len() == n { v } else { let mut more = v; more.push(v.len()); upto(more, n) }
fn grown(v: Vec[i32], x: i32): Vec[i32] = { let mut w = v; w.push(x); w }
fn keeper(v: Vec[i32]): box fn(i32) -> Vec[i32] = fn(x: i32): Vec[i32] = { with AllocError = core.trap_on_oom(); grown(v, x) }
fn or[A](o: Option[A], other: A): A = match o { Option.some(x) => x, Option.none => other }
fn both[A](x: A, n: i32): (A, A) = if n == 0 { (x, x) } else { let (p, q) = both(Option.some(x), n - 1); (or(p, x), or(q, x)) }
fn unknown(v: Vec[i32], n: i32): (Vec[i32], Vec[i32]) = { let (p, q) = both(grown(v, 0), n); let mut w = p; w.push(5); (w, q) }
fn asked{Ask}(): (Vec[String], Vec[String]) = { let mut mine = Vec#{"a"}; let mut given = Ask.ask(mine); mine.push("z"); given.push("y"); (mine, given) }
fn shout(s: Bytes): (Bytes, Bytes, Bytes) = { let mut a = s; a.push(33); let mut b = s; b.push(63); (s, a, b) }
fn tail(s: Bytes): Bytes = s.slice(1, s.len())
fn main(): () = ()
`;

const consumer = `import assert from "node:assert/strict";
import { added, asked, counted, keeper, pushed, shout, sum, table, tail, unknown, widened } from "./arrays.mjs";

// Vecs in Vecs and in structs are arrays all the way down.
const rows = table();
assert.ok([rows, rows[0].cells, rows[0].cells[0]].every((array) => Array.isArray(array)));
const names: string[] = rows.map(({ name }) => name.toUpperCase());
const totals: number[] = rows.flatMap(({ cells }) => cells.map((cell) => cell.reduce((left, right) => left + right, 0)));
assert.deepEqual([names, totals, JSON.stringify(rows[0].cells)], [["A", "B"], [3, 3], "[[1,2],[3]]"]);
const typed: readonly (readonly number[])[] = rows[0].cells;
assert.equal(sum(typed), 6);
assert.equal(sum([[1, 2], [], [3, 4]]), 10);

// A value stays what it was when another made from it changes, and so does an array of the host's.
const mine = [[1], [2]];
const [more, wide] = [added(mine, [3]), widened(mine, 9)];
assert.deepEqual([mine, more, wide], [[[1], [2]], [[1], [2], [3]], [[1, 9], [2]]]);
mine[0].push(7);
assert.deepEqual([more, wide, widened(more, 8), more], [[[1], [2], [3]], [[1, 9], [2]], [[1, 8], [2], [3]], [[1], [2], [3]]]);
const [before, after] = pushed([1, 2], 3);
assert.deepEqual([before, after, pushed(after, 4), after], [[1, 2], [1, 2, 3], [[1, 2, 3], [1, 2, 3, 4]], [1, 2, 3]]);

// Also where a function value or a handler holds it, or a type parameter hides that it is a Vec.
const given = [1];
const keep = keeper(given);
given.push(99);
assert.deepEqual([keep(2), keep(3)], [[1, 2], [1, 3]]);
for (const depth of [0, 1, 5, 40]) { assert.deepEqual(unknown([1], depth), [[1, 0, 5], [1, 0]]); }
const [host, seen]: [string[], (readonly string[])[]] = [["h"], []];
const answered = asked.with({ Ask: { ask: (names) => { seen.push(names); return host; } } }).run();
assert.deepEqual([[...answered], host, seen], [[["a", "z"], ["h", "y"]], ["h"], [["a"]]]);

// A Bytes is a Uint8Array, and a slice a view of it.
const text = new TextEncoder().encode("hi");
const spelled = shout(text).map((bytes) => new TextDecoder().decode(bytes));
assert.deepEqual([spelled, new TextDecoder().decode(text)], [["hi", "hi!", "hi?"], "hi"]);
const [whole] = shout(text);
assert.ok(whole instanceof Uint8Array && tail(whole).buffer === whole.buffer);

// An array nothing else holds grows in place: building one copies none as long as it gets.
const copies: number[] = [];
const iterate = Array.prototype[Symbol.iterator];
const spread = { value(this: unknown[]) { if (this.length > 100) { copies.push(this.length); } return iterate.call(this); }, configurable: true, writable: true };
Object.defineProperty(Array.prototype, Symbol.iterator, spread);
const built = counted(1000);
Object.defineProperty(Array.prototype, Symbol.iterator, { ...spread, value: iterate });
assert.deepEqual([built.length, built[999], copies], [1000, 999, []]);

export const misused = (): void => {
  // @ts-expect-error a Vec's array is not written outside Lumo
  rows.push(rows[0]);
  // @ts-expect-error nor is one inside it
  rows[0].cells[0][0] = 1;
};
assert.throws(misused, TypeError);
`;

// Writes the module's three outputs and the consumer to a directory.
const write = async (directory: string): Promise<void> => {
  const program = toLtir(source, "lumo", { core: await readCoreModules(), moduleName: "arrays" });
  const { module, declarations } = emitArtifacts(program, { root: "arrays", mode: "js:dts" });
  await Promise.all([
    writeFile(`${directory}/package.json`, '{"type":"module"}\n'),
    writeFile(`${directory}/arrays.mjs`, module),
    writeFile(`${directory}/arrays.d.mts`, declarations ?? assert.fail("missing declarations")),
    writeFile(`${directory}/typed.ts`, emitArtifacts(program, { root: "arrays", mode: "ts" }).module),
    writeFile(`${directory}/consumer.mts`, consumer),
  ]);
};

await test("a Vec is an array in TypeScript, nested ones too, and an old value survives a push to a new one", async () => {
  const directory = await mkdtemp(`${tmpdir()}/lumo-js-arrays-`);
  try {
    await write(directory);
    await executeFile(tsc, [...flags, "typed.ts", "consumer.mts"], { cwd: directory });
    await executeFile(process.execPath, ["consumer.mts"], { cwd: directory });
    assert.match(await readFile(`${directory}/arrays.d.mts`, "utf8"), /cells: readonly \(readonly number\[\]\)\[\]/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

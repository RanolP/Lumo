import { executeFile, reported } from "./reported.ts";
import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { entryName } from "#src/link.ts";
import { print } from "#src/lipir/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { toLinked } from "#src/lipir/lipir.ts";
import { toLtir } from "./linking.ts";

// Static linking (lipir.typ 정적 연결) writes the caps and types a program fixes into copies of its functions. A program
// Computes the same with and without it, so these tests run what it has to tell apart, and read what it left dynamic.
const fixture = `${import.meta.dirname}/fixtures/linking/static-link.lumo`;
const repository = `${import.meta.dirname}/../..`;
const core = await readCoreModules();
const demo = (source: string): ReturnType<typeof toLtir> => toLtir(source, "lumo", { moduleName: "demo", core });
// The LIPIR of a program whose platform calls one function, main if nothing else is said.
const linked = (source: string, exported = entryName("demo")): string => print(toLinked(demo(source), { exported: [exported], platform: () => true }));
const occurrences = (text: string, part: Readonly<RegExp>): number => [...text.matchAll(part)].length;

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C static linking test";

// Known, around, bound, mixed, stopped and added, then what recursion through handlers, types and impls gives.
const expected = "42\n44\n8\n10\n30\n30\n41\n120\n2\n";

await test("a program computes the same whether its caps are fixed or handed over on ts", async () => {
  const { stdout } = await reported("ts", fixture);
  assert.equal(stdout, expected);
});

await test("a program computes the same whether its caps are fixed or handed over on c, and releases every cell", { skip: skipC }, async () => {
  const { stdout, stderr } = await reported("c", fixture, { LUMO_CHECK: "1" });
  assert.equal(stdout, expected);
  assert.match(stderr, /^lumo: 0 live objects\n$/u);
});

const ask = "cap Ask { fn ask(): i32; }\nfn count{Ask}(n: i32): i32 = if n == 0 { Ask.ask() } else { count(n - 1) }\n";
const answering = (name: string): string => `fn ${name}(): i32 = { with Ask { fn ask(): i32 = 21; }; count(3) }\n`;

await test("a call of an operation is a direct call when its handler binds nothing, and is not when it binds a value", () => {
  const performed = /call ref [^\n]*`ask`/u;
  assert.doesNotMatch(linked(`${ask}${answering("main")}`), performed);
  assert.match(linked(`${ask}fn bound(n: i32): i32 = { with Ask { fn ask(): i32 = n; }; count(n) }\n`, "_L4demo5bound"), performed);
});

await test("calls that install handler around handler are copied for only so far, and a polymorphically recursive function is not copied", async () => {
  const most = 40;
  const text = linked(await readFile(fixture, "utf8"));
  const copies = (name: string): number => occurrences(text, new RegExp(`^fn !?_L4demo\\d+${name}(?:@\\d+)?\\b`, "gmu"));
  assert.ok(copies("deeper") > 1 && copies("deeper") < most, `${copies("deeper")} copies of deeper`);
  assert.equal(copies("wrapped"), 1);
});

await test("functions no export reaches are left out, and functions with the same code are one", () => {
  const text = linked(`${ask}fn unused(): i32 = 1\n${answering("left")}${answering("right")}fn main(): i32 = left() * right()\n`);
  assert.doesNotMatch(text, /unused/u);
  assert.equal(occurrences(text, /^fn [^\n(]*count/gmu), 1);
});

await test("an exported function takes a cap for its own type parameter when it is called", () => {
  const text = linked("fn wrap[A](a: A): usize = { let mut x: Vec[Option[A]] = Vec.new(); x.push(Option.some(a)); x.len() + 1 }\nfn main(): usize = wrap(1)\n", "_L4demo4wrap");
  assert.doesNotMatch(text, /platform\.`Array/u);
  assert.match(text, /platform\.`IntAdd/u);
});

await test("the caps a function value of main binds are fixed too", () => {
  const text = linked("fn applied(f: box fn (i32) -> i32, n: i32): i32 = if n == 0 { f(n) } else { applied(f, n - 1) }\nfn main(): i32 = applied(fn (n: i32): i32 = n + 1, 3)\n");
  assert.doesNotMatch(text, /call ref (?!platform)[^\n]*`trapping_add`/u);
  assert.match(text, /call ref platform[^\n]*`trapping_add`/u);
});

const pair = (last: string): string => linked(`fn ping(n: i32): i32 = if n == 0 { 1 } else { pong(n - 1) }\nfn pong(n: i32): i32 = if n == 0 { ${last} } else { ping(n - 1) }\nfn main(): i32 = ping(7)\n`);

await test("functions that call each other are one when their code is the same all the way round", () => {
  const [same, different] = [pair("1"), pair("2")].map((text) => occurrences(text, /^fn [^\n(]*p[io]ng/gmu));
  assert.deepEqual({ same, different }, { same: 1, different: 2 });
});

await test("C calls the runtime's operations by name", () => {
  const code = emitC(demo("fn main(): i32 = 1 + 2\n"), { root: "demo" });
  assert.match(code, /^ {2}lumo_add_i32_\d+\(/mu);
});

import { linkLumo, toLtir } from "./linking.ts";
import { ModuleError } from "#src/link.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const coreModule = { name: "core", package: "core", source: core };

const util = { name: "demo.util", package: "demo", source: "enum Color { .red, .blue }\nfn score(c: Color): i32 = match c { Color.red => 20, Color.blue => 1 }\nfn twice(x: i32): i32 = x + x + 2\n" };
const failsIn = (module: string, pattern: Readonly<RegExp>) => (error: unknown): boolean => error instanceof ModuleError && error.module === module && pattern.test(error.message);
const runLinked = async (root: string): Promise<unknown> => {
  const program = linkLumo([{ name: "demo", package: "demo", source: root }, util, coreModule], "demo");
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root: "demo" }))}`);
  return module?.main(() => ({}));
};

await test("an imported module's functions, enum type, variants and patterns are reached through its name", async () => {
  const expected = 42;
  assert.equal(await runLinked("import demo.util\nfn main(): i32 = util.twice(util.score(util.Color.red))\n"), expected);
  assert.equal(await runLinked("import demo.util\nfn own(c: util.Color): i32 = match c { util.Color.red => 20, util.Color.blue => 0 }\nfn main(): i32 = util.twice(own(util.Color.red))\n"), expected);
  assert.equal(await runLinked("import \"demo.util\" as u\nfn main(): i32 = u.twice(u.score(u.Color.red))\n"), expected);
});

await test("linked LTIR qualifies every module's names, the root's too, keeps each written name as a tag, and tags variants with their own module", () => {
  const printed = print(linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn twice(x: i32): i32 = util.twice(x)\nfn main(): i32 = twice(1)\n" }, util, coreModule], "demo"));
  assert.match(printed, /^fn _L4demo4main`main` /mu);
  assert.match(printed, /^fn _L4demo5twice`twice` /mu);
  assert.match(printed, /^fn _L4demo4util5twice`twice` /mu);
  assert.match(printed, /`demo\.util#Color\.red~0`/u);
  assert.equal(print(toLtir(printed, "ltir")), printed);
});

await test("a local of an imported module may share a name with a function of the root", async () => {
  const counter = { name: "demo.counter", package: "demo", source: "fn count(mut found: i32, n: i32): i32 = match n == 0 { Bool.true => found, Bool.false => { found = found + 1; count(mut found, n - 1) } }\n" };
  const program = linkLumo([{ name: "demo", package: "demo", source: "import demo.counter\nfn found(x: i32): i32 = x\nfn main(): i32 = { let mut n = found(40); counter.count(mut n, 2) }\n" }, counter, coreModule], "demo");
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root: "demo" }))}`);
  const expected = 42;
  assert.equal(module?.main(() => ({})), expected);
});

await test("import errors name the module they are in", () => {
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.nope\nfn main(): i32 = 1\n" }, coreModule], "demo"), failsIn("demo", /unknown module demo\.nope/u));
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util.missing(1)\n" }, util, coreModule], "demo"), failsIn("demo", /^2:18: unknown function missing/u));
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util(1)\n" }, util, coreModule], "demo"), failsIn("demo", /module util is not a value/u));
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = 1\n" }, { name: "demo.util", package: "demo", source: "import demo\nfn f(): i32 = 1\n" }, coreModule], "demo"), failsIn("demo", /import cycle: demo -> demo\.util -> demo/u));
  assert.throws(() => toLtir("import demo.util\nfn main(): i32 = 1\n", "lumo", { core }), /unknown module demo\.util/u);
});

await test("an imported module's structs are built, read and matched without naming their variant", async () => {
  const structs = { name: "demo.shapes", package: "demo", source: "struct Point { x: i32, y: i32 }\nstruct Meters(i32)\nstruct Unit\n" };
  const source = "import demo.shapes\nfn main(): i32 = { let p = shapes.Point { x: 30, y: 2 }; let shapes.Point { y, .. } = p; let shapes.Meters(m) = shapes.Meters(8); match shapes.Unit { shapes.Unit => p.x + y + m + shapes.Meters(2).0 } }\n";
  const program = linkLumo([{ name: "demo", package: "demo", source }, structs, coreModule], "demo");
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root: "demo" }))}`);
  const expected = 42;
  assert.equal(module?.main(() => ({})), expected);
});

await test("a core submodule sees core's prelude, performs core's implicit caps, and keeps only what the program reaches", async () => {
  const io = { name: "core.io", package: "core", source: "import core\nenum Flag { .on, .off }\nfn flag(b: Bool): Flag = match b { Bool.true => Flag.on, Bool.false => Flag.off }\nfn order(a: i32, b: i32): Ordering = core.Compare.compare(a, b)\nfn unused(): i32 = 7\n" };
  const program = linkLumo([{ name: "demo", package: "demo", source: "import core.io\nfn main(): i32 = match (io.flag(Bool.true), io.order(1, 2)) { (io.Flag.on, Ordering.less) => 42, _ => 0 }\n" }, io, coreModule], "demo");
  assert.doesNotMatch(print(program), /unused/u);
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root: "demo" }))}`);
  const expected = 42;
  assert.equal(module?.main(() => ({})), expected);
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import core\nfn main(): Ordering = core.Compare.compare(1, 2)\n" }, coreModule], "demo"), /performed only in core/u);
});

const shapes = { name: "demo.shapes", package: "demo", source: "struct Point { x: i32, y: i32 }\nimpl Point { fn norm(self: Self): i32 = self.x + self.y; fn origin(): Self = Point { x: 0, y: 0 }; }\nfn make(): Point = Point { x: 40, y: 2 }\next impl[T] Option[T] { fn or(self: Self, d: T): T = match self { Option.some(v) => v, Option.none => d }; }\next impl i32 { fn twice(self: Self): i32 = self + self; }\n" };
const other = { name: "demo.other", package: "demo", source: "ext impl i32 { fn twice(self: Self): i32 = self + self + 1; }\n" };
const mid = { name: "demo.mid", package: "demo", source: "import demo.shapes\nfn get(): shapes.Point = shapes.make()\n" };
const linkShapes = (root: string): ReturnType<typeof linkLumo> => linkLumo([{ name: "demo", package: "demo", source: root }, shapes, other, mid, coreModule], "demo");
const runShapes = async (root: string): Promise<unknown> => {
  const code = emit(linkShapes(root), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};

await test("type impl fns reach every module that holds the type; ext impl fns are called from the module and its importers", async () => {
  const expected = 42;
  assert.equal(await runShapes("import demo.mid\nfn main(): i32 = mid.get().norm()\n"), expected);
  assert.equal(await runShapes("import demo.shapes\nfn main(): i32 = { let o: Option[i32] = Option.none; o.or(40) + shapes.Option.or(Option.some(2), 0) + shapes.Point.origin().norm() }\n"), expected);
  assert.equal(await runShapes("import demo.shapes\next impl shapes.Point { fn sum(self: Self): i32 = self.x + self.y; }\nfn main(): i32 = shapes.make().sum()\n"), expected);
  assert.equal(await runShapes("import demo.shapes\nimport demo.other\nfn main(): i32 = { let x: i32 = 20; shapes.i32.twice(x) + other.i32.twice(0) + 1 }\n"), expected);
});

await test("ext impl fns do not pass through imports, and two modules' fns of one name are called qualified", () => {
  assert.throws(() => linkShapes("import demo.mid\nfn main(): i32 = { let o: Option[i32] = Option.none; o.or(1) }\n"), failsIn("demo", /Option\[i32\] has no function or/u));
  assert.throws(() => linkShapes("import demo.shapes\nimport demo.other\nfn main(): i32 = { let x: i32 = 1; x.twice() }\n"), failsIn("demo", /could be shapes.i32.twice or other.i32.twice/u));
  assert.throws(() => linkShapes("import demo.shapes\next impl shapes.Point { fn norm(self: Self): i32 = 0; }\n"), failsIn("demo", /fn norm is already Point's own/u));
});

const hidden = { name: "demo.hidden", package: "demo", source: "struct Pair { x: i32, priv y: i32 }\nstruct Meters(priv i32)\nenum Tag { .open(i32), .shut(i32, priv i32) }\nimpl Meters { fn new(m: i32): Self = Meters(m); fn get(self: Self): i32 = self.0; }\nimpl Pair { fn new(x: i32): Self = Pair { x: x, y: 2 }; fn second(self: Self): i32 = self.y; }\nfn sum(p: Pair): i32 = { let Pair { x, y } = p; x + y }\nfn shut(): Tag = match Tag.shut(1, 2) { Tag.shut(_, n) => Tag.open(n), t => t }\n" };
const linkHidden = (root: string): ReturnType<typeof linkLumo> => linkLumo([{ name: "demo", package: "demo", source: root }, hidden, coreModule], "demo");

await test("priv fields are read, matched and built in their module, and through its type impl fns from another", async () => {
  const code = emit(linkHidden("import demo.hidden\nfn main(): i32 = { let p = hidden.Pair.new(10); let hidden.Pair { x, .. } = p; let t = match hidden.shut() { hidden.Tag.open(n) => n, _ => 0 }; x + p.second() + hidden.sum(p) + hidden.Meters.new(16).get() + t }\n"), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  const expected = 42;
  assert.equal(module?.main(() => ({})), expected);
});

await test("outside their module, priv fields are not read, assigned, named in patterns or built", () => {
  const failures: readonly (readonly [string, RegExp])[] = [
    ["fn main(): i32 = hidden.Pair.new(1).y", /field y of Pair is priv to module demo\.hidden; it is not read/u],
    ["fn main(): i32 = hidden.Meters.new(1).0", /position 0 of Meters is priv/u],
    ["fn set(mut p: hidden.Pair): () = p.y = 1", /field y of Pair is priv/u],
    ["fn inc(mut n: i32): () = ()\nfn main(): () = { let p = hidden.Pair.new(1); inc(mut p.y) }", /field y of Pair is priv/u],
    ["ext impl i32 { fn inc(mut self: Self): () = (); }\nfn main(): () = { let p = hidden.Pair.new(1); p.y.inc() }", /field y of Pair is priv/u],
    ["fn main(): i32 = { let hidden.Pair { y, .. } = hidden.Pair.new(1); y }", /field y of Pair is priv to module demo\.hidden; a pattern outside it cannot name it$/u],
    ["fn main(): i32 = { let hidden.Meters(_) = hidden.Meters.new(1); 0 }", /position 0 of Meters is priv to module demo\.hidden; a pattern outside it cannot name it, even as _/u],
    ["fn main(): i32 = match hidden.shut() { hidden.Tag.shut(_, _) => 0, _ => 1 }", /position 1 of Tag is priv/u],
    ["fn main(): hidden.Pair = hidden.Pair { x: 1, y: 2 }", /Pair is built only in module demo\.hidden, since its field y is priv/u],
    ["fn main(): hidden.Meters = hidden.Meters(1)", /Meters is built only in module demo\.hidden, since its position 0 is priv/u],
    ["fn main(): hidden.Tag = hidden.Tag.shut(1, 2)", /Tag\.shut is built only in module demo\.hidden/u],
    ["ext impl hidden.Meters { fn peek(self: Self): i32 = self.0; }", /position 0 of Meters is priv/u],
  ];
  for (const [source, pattern] of failures) { assert.throws(() => linkHidden(`import demo.hidden\n${source}\n`), failsIn("demo", pattern), source); }
});

await test("a with names an imported module's named impl through the module", async () => {
  const order = { name: "demo.order", package: "demo", source: "impl descending() = i32: PartialOrd { fn partial_cmp(left: i32, right: i32): Option[Ordering] = PartialOrd.partial_cmp(right, left); }\n" };
  const program = linkLumo([{ name: "demo", package: "demo", source: "import demo.order\nfn code(b: Bool): i32 = match b { Bool.true => 1, Bool.false => 10 }\nfn main(): i32 = code({ with PartialOrd[i32] = order.descending(); 1 < 2 }) + code(1 < 2)\n" }, order, coreModule], "demo");
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(program, { root: "demo" }))}`);
  const oneTrueOneFalse = 11;
  assert.equal(await module?.main(() => ({})), oneTrueOneFalse);
  assert.throws(() => linkLumo([{ name: "demo", package: "demo", source: "import demo.order\nfn f(): Bool = { with PartialOrd[i32] = order.ascending(); 1 < 2 }\nfn main(): i32 = 1\n" }, order, coreModule], "demo"), failsIn("demo", /unknown impl order\.ascending/u));
});

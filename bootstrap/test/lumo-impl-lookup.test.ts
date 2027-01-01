import { ModuleError } from "#src/link.ts";
import type { ModuleSource } from "#src/link.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { linkLumo } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const coreModule = { name: "core", source: await readCore(), package: "core" };
// Links modules, each in the package it names, and runs the first one's main.
const run = async (modules: readonly ModuleSource[]): Promise<unknown> => {
  const root = modules[0]?.name ?? "";
  const code = emit(linkLumo([...modules, coreModule], root), { root });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};
const failsIn = (module: string, pattern: Readonly<RegExp>) => (error: unknown): boolean => error instanceof ModuleError && error.module === module && pattern.test(error.message);

const describe = "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\nimpl Money: Describe { fn describe(it: Money): i32 = 40; }\n";

await test("of a blanket impl and an impl for Money, a call on Money takes the more specific Money impl", async () => {
  const expected = 41;
  assert.equal(await run([{ name: "demo", source: `${describe}fn main(): i32 = Describe.describe(Money(5)) + Describe.describe(Bool.true)\n`, package: "demo" }]), expected);
});

await test("a generic site keeps the impl that matches its type parameter, the blanket one, as before most-specific selection", async () => {
  // Whether it should take Money's impl once T is Money is not decided; this pins today's behavior.
  const expected = 1;
  assert.equal(await run([{ name: "demo", source: `${describe}fn via[T](x: T): i32 = Describe.describe(x)\nfn main(): i32 = via(Money(5))\n`, package: "demo" }]), expected);
});

await test("two impls that overlap with neither more specific than the other are an error where an instance needs one", async () => {
  const source = "cap Mix[B] { fn mix(a: Self, b: B): i32; }\nstruct Money(i32)\nimpl[T] T: Mix[i32] { fn mix(a: T, b: i32): i32 = 1; }\nimpl[U] Money: Mix[U] { fn mix(a: Money, b: U): i32 = 2; }\n";
  assert.throws(() => linkLumo([{ name: "demo", source: `${source}fn main(): i32 = Mix.mix(Money(5), 3i32)\n`, package: "demo" }, coreModule], "demo"), failsIn("demo", /two impls implement \{Mix\[Money, i32\]\}, and neither is more specific than the other/u));
  // Each alone, or where only one matches, is fine.
  const expected = 3;
  assert.equal(await run([{ name: "demo", source: `${source}fn main(): i32 = Mix.mix(Bool.true, 3i32) + Mix.mix(Money(5), Bool.true)\n`, package: "demo" }]), expected);
});

const caps = { name: "caps", source: "cap Shown { fn shown(it: Self): i32; }\n", package: "caps" };
const money = { name: "money", source: "struct Money(i32)\n", package: "money" };

await test("an unnamed impl of a foreign cap for a foreign type, in a third package, is an orphan; a named one is not", async () => {
  const orphan = "import caps\nimport money\nimpl money.Money: caps.Shown { fn shown(it: money.Money): i32 = 7; }\nfn main(): i32 = 0\n";
  assert.throws(() => linkLumo([{ name: "app", source: orphan, package: "app" }, caps, money, coreModule], "app"), failsIn("app", /impl of \{Shown\[Money\]\} is an orphan/u));
  const named = "import caps\nimport money\nimpl seven() = money.Money: caps.Shown { fn shown(it: money.Money): i32 = 7; }\nfn main(): i32 = { with caps.Shown[money.Money] = seven(); caps.Shown.shown(money.Money(1)) }\n";
  const expected = 7;
  assert.equal(await run([{ name: "app", source: named, package: "app" }, caps, money]), expected);
});

await test("an unnamed impl may live in any module of the package of its cap or of a head type in its instance", async () => {
  const impl = "import caps\nimport money\nimpl money.Money: caps.Shown { fn shown(it: money.Money): i32 = 7; }\n";
  const expected = 7;
  // Only the modules of app's package are linked without an import, so app imports the one in another package that declares the impl.
  const program = (name: string, owner: string): readonly ModuleSource[] => [{ name: "app", source: `import caps\nimport money\nimport "${name}" as extra\nfn main(): i32 = caps.Shown.shown(money.Money(1))\n`, package: "app" }, { name, source: impl, package: owner }, caps, money];
  assert.equal(await run(program("caps.money", "caps")), expected);
  assert.equal(await run(program("money.shown", "money")), expected);
});

await test("an unnamed impl is found in the packages of its cap and head types, without importing the module that declares it", async () => {
  const shapes = { name: "shapes", source: "struct Circle(i32)\n", package: "shapes" };
  const show = { name: "show", source: "import shapes\ncap Show { fn show(it: Self): i32; }\nimpl shapes.Circle: Show { fn show(it: shapes.Circle): i32 = match it { shapes.Circle(r) => r * 2 }; }\n", package: "show" };
  const display = { name: "display", source: "import show\nfn display[T: show.Show](x: T): i32 = show.Show.show(x)\n", package: "display" };
  // The app module imports neither show nor a module that implements Show for Circle; the impl is in show's package.
  const expected = 42;
  assert.equal(await run([{ name: "app", source: "import shapes\nimport display\nfn main(): i32 = display.display(shapes.Circle(21))\n", package: "app" }, display, show, shapes]), expected);
});

await test("an instance resolves to the same impl in every module, whatever each imports and whenever it is elaborated", async () => {
  // Regression: app.c, which imports only app.a, took the blanket impl while app took app.b's Money impl for the same instance.
  const declaring = { name: "app.a", source: "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\n" , package: "app" };
  const implementing = { name: "app.b", source: "import app.a\nimpl a.Money: a.Describe { fn describe(it: a.Money): i32 = 40; }\n" , package: "app" };
  const calling = { name: "app.c", source: "import app.a\nfn c(): i32 = a.Describe.describe(a.Money(5))\n" , package: "app" };
  const app = { name: "app", source: "import app.b\nimport app.c\nimport app.a\nfn main(): i32 = c.c() * 100 + a.Describe.describe(a.Money(5))\n" , package: "app" };
  const expected = 4040;
  assert.equal(await run([app, declaring, implementing, calling]), expected);
});

await test("an unnamed impl in a module of the program's package is seen though no module imports that module", async () => {
  // Regression: app.b, which nothing imported, was never linked, so the call took the blanket impl.
  const declaring = { name: "app.a", source: "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\n" , package: "app" };
  const implementing = { name: "app.b", source: "import app.a\nimpl a.Money: a.Describe { fn describe(it: a.Money): i32 = 40; }\n" , package: "app" };
  const app = { name: "app", source: "import app.a\nfn main(): i32 = a.Describe.describe(a.Money(5))\n" , package: "app" };
  const expected = 40;
  assert.equal(await run([app, declaring, implementing]), expected);
});

await test("an unnamed impl in any module of a package the program uses is seen though no module imports that module", async () => {
  // Regression: only the root's package was linked whole, so caps.b, which nothing imported, was never linked and the call
  // Took the blanket impl. Its unreached declarations are pruned, so linking the whole package does not grow the program.
  const declaring = { name: "caps.a", source: "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\n" , package: "caps" };
  const implementing = { name: "caps.b", source: "import caps.a\nimpl a.Money: a.Describe { fn describe(it: a.Money): i32 = 40; }\nfn unreachedHelper(): i32 = 99\n" , package: "caps" };
  const app = { name: "app", source: "import caps.a\nfn main(): i32 = a.Describe.describe(a.Money(5))\n" , package: "app" };
  const modules = [app, declaring, implementing];
  const expected = 40;
  assert.equal(await run(modules), expected);
  const linked = linkLumo([...modules, coreModule], "app").declarations.map((declaration) => declaration.name);
  assert.ok(!linked.some((name) => name.includes("unreachedHelper")), `unreached caps.b declaration kept: ${linked.join(", ")}`);
});

await test("a package named with dots is one package, so an unnamed impl in a sibling package is an orphan", () => {
  // Official package names contain dots, as x.unicode.text-segmenter does; x.unicode.a and x.unicode.b are two packages,
  // Not two modules of a package x, so b may not implement a's cap for a's type without naming the impl.
  const declaring = { name: "x.unicode.a", source: "cap Shown { fn shown(it: Self): i32; }\nstruct Glyph(i32)\n", package: "x.unicode.a" };
  const implementing = { name: "x.unicode.b", source: "import x.unicode.a\nimpl a.Glyph: a.Shown { fn shown(it: a.Glyph): i32 = 7; }\nfn main(): i32 = 0\n", package: "x.unicode.b" };
  assert.throws(() => linkLumo([implementing, declaring, coreModule], "x.unicode.b"), failsIn("x.unicode.b", /impl of \{Shown\[Glyph\]\} is an orphan/u));
});

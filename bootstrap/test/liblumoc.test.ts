// The compiler as its users call it: what is wrong with a program comes back as values, one program tells another nothing,
// And a call stops when its queries do.
import { CancelledError, MisuseError, build, cancellable, check, emit, importsOf, print, remembering, show, withTests } from "#src/liblumoc/index.ts";
import type { Input, Ltir, Module, Program, Queries } from "#src/liblumoc/index.ts";
import assert from "node:assert/strict";
import { readLibraries } from "#src/liblumoc/node.ts";
import { test } from "node:test";

const libraries = await readLibraries();
const queries = remembering();
const demo = (...files: readonly string[]): Module => ({ name: "demo", package: "demo", files: files.map((text, index) => ({ name: `${index}.lumo`, text })) });
const program = (...files: readonly string[]): Program => ({ root: "demo", modules: [demo(...files), ...libraries] });
const wrongIn = (...files: readonly string[]): readonly string[] => check(program(...files), { queries }).diagnostics.map((diagnostic) => show(diagnostic));

await test("an error is a value, at its place in the file it is in", () => {
  const { diagnostics } = check(program("fn f(): i32 = 1\n", "// 한글\nfn main(): i32 = f() + nope()\n"), { queries });
  assert.deepEqual(diagnostics, [{ severity: "error", message: "unknown name nope", at: { file: "1.lumo", range: { start: 29, end: 33 }, line: 2, column: 24 } }]);
  assert.deepEqual(diagnostics.map((diagnostic) => show(diagnostic)), ["1.lumo:2:24: unknown name nope"]);
  assert.deepEqual(wrongIn("fn main() = ()\n", "import core\nimport x.y\n"), ["1.lumo:2:1: unknown module x.y"]);
  assert.deepEqual(wrongIn("fn main( = ()\n").map((line) => line.split(" ")[0]), ["0.lumo:1:10:"]);
});

await test("one build serves every target, and what a target cannot express is a diagnostic", () => {
  const { ltir } = build(program("fn main(): i32 = { let x: u65 = 1; if x == 1 { 0 } else { 1 } }\n"), { queries });
  assert.ok(ltir !== undefined);
  assert.match(emit(ltir, { backend: "js", mode: "ts", ending: "exit" }).code ?? "", /main/u);
  assert.deepEqual(emit(ltir, { backend: "c", ending: "exit" }), { code: undefined, diagnostics: [{ severity: "error", message: "C representation of u65 is undecided: widths above 64 are not supported" }] });
});

await test("a file of LTIR or LMIR is a program too", () => {
  const input = { dialect: "ltir", file: { name: "a.ltir", text: "fn main (): return () := return nope\n" } } as const;
  assert.deepEqual(build(input, { queries }).diagnostics.map((diagnostic) => show(diagnostic)), ["a.ltir:1:33: unknown value 'nope'"]);
});

await test("a checked program prints as text that builds to the same program, and nothing but build makes one", () => {
  const { ltir } = build(program("fn main(): i32 = { let x = \"ab\"; if x == \"ab\" { 0 } else { 1 } }\n"), { queries });
  assert.ok(ltir !== undefined);
  const again = build({ dialect: "ltir", file: { name: "main.ltir", text: print(ltir) }, root: ltir.root }, { queries }).ltir;
  assert.ok(again !== undefined);
  for (const backend of ["js", "c"] as const) { assert.equal(emit(again, { backend, ending: "exit" }).code, emit(ltir, { backend, ending: "exit" }).code); }
  // Tsc fails here if an object with the same public members were one.
  const passes: Pick<Ltir, keyof Ltir> extends Ltir ? true : false = false;
  assert.equal(passes, false);
});

await test("a program after another comes out as it does alone", () => {
  const inputs = ["struct P { x: i32 }\nfn main(): i32 = P { x: 1 }.x\n", "struct P { x: String }\nfn main(): i32 = P { x: 1 }.x\n"].map((text) => program(text));
  const alone = inputs.map((input) => build(input, { queries: remembering() }));
  assert.deepEqual(alone.map(({ diagnostics }) => diagnostics.length), [0, 1]);
  assert.deepEqual([...inputs, ...inputs].map((input) => build(input, { queries })), [...alone, ...alone]);
});

// The handler, and how many queries were computed through it.
const counting = (kept: Queries): { readonly queries: Queries; readonly computed: () => number } => {
  let computed = 0;
  const run: Queries["run"] = (query, answer) => kept.run({ ...query, compute: (ask) => { computed += 1; return query.compute(ask); } }, answer);
  return { queries: { hash: kept.hash, run }, computed: () => computed };
};

// The part of a check done before it stops, and a bound on how many queries a query is inside.
const part = 0.5;
const inside = 10;

await test("a cancelled check throws, and the next one finds what it finished", () => {
  const [kept, whole] = [remembering(), counting(remembering())];
  check(program("fn main() = ()\n"), { queries: whole.queries });
  const before = counting(kept);
  const most = Math.ceil(whole.computed() * part);
  const half = cancellable(before.queries, () => before.computed() > most);
  assert.throws(() => check(program("fn main() = ()\n"), { queries: half }), CancelledError);
  assert.ok(before.computed() > most && before.computed() < whole.computed());
  const after = counting(kept);
  assert.deepEqual(check(program("fn main() = ()\n"), { queries: after.queries }).diagnostics, []);
  // Each query the first check was inside when it stopped is computed again, and nothing else.
  assert.ok(after.computed() < whole.computed() - most + inside, `${after.computed()} after ${before.computed()} of ${whole.computed()}`);
});

await test("a module's tests are one more file of it", () => {
  const adds = "import std.test\n#[test]\nfn adds{test.Test}() = ()\n";
  const { module: tested, diagnostics } = withTests(demo(adds), { queries });
  assert.deepEqual(diagnostics, []);
  assert.ok(tested !== undefined);
  assert.deepEqual(check({ root: "demo", modules: [tested, ...libraries] }, { queries }).diagnostics, []);
  assert.deepEqual(withTests(demo("fn f() = ()\n"), { queries }), { diagnostics: [], module: undefined });
  const twice = withTests(demo(adds, "\nfn main() = ()\n"), { queries });
  assert.deepEqual(twice.diagnostics.map((diagnostic) => show(diagnostic)), ["1.lumo:2:1: lumo test makes the module's main; a module with #[test] fns cannot declare one"]);
});

await test("a module's imports are its files' paths as written, and none when it does not parse", () => {
  const imports = ["import demo.util\n", "fn (\n"].map((text) => importsOf(demo("import std.fs\n", text), { queries }));
  assert.deepEqual(imports, [["std.fs", "demo.util"], []]);
});

await test("a program its caller put together wrong throws, as no text of its author's could mend it", () => {
  const right = program("fn main() = ()\n");
  const wrong: readonly (readonly [Input, string])[] = [
    [{ ...right, root: "none" }, "the program has no module none, its root"],
    [{ ...right, modules: [...right.modules, ...right.modules.slice(0, 1)] }, "the program has two modules named demo"],
    [{ ...right, modules: right.modules.slice(0, 1) }, "the program has no module core, which every program links"],
  ];
  for (const [input, message] of wrong) { assert.throws(() => build(input, { queries }), new MisuseError(message)); }
});

import { mkdtemp, writeFile } from "node:fs/promises";
import { Syntax } from "#ide/syntax.ts";
import { Workspace } from "#ide/project.ts";
import { analyzeSyntax } from "#ide/analyze.ts";
import assert from "node:assert/strict";
import { checkFile } from "#ide/check.ts";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// The rule and line of each diagnostic of a file outside any package, which is a package of its own.
const lint = async (text: string): Promise<readonly string[]> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-lint-"));
  const file = path.join(directory, "main.lumo");
  await writeFile(file, text);
  const syntax = new Syntax(text);
  const diagnostics = analyzeSyntax(file, syntax, await checkFile(new Workspace(), file));
  return diagnostics.map((diagnostic) => {
    const { line } = syntax.lines.position(diagnostic.range.start);
    return `${diagnostic.code ?? diagnostic.source}@${line + 1}: ${diagnostic.message}`;
  });
};

await test("naming wants snake_case functions and PascalCase types", async () => {
  assert.deepEqual(await lint("enum color { .red }\nfn Main(): i32 = 0\n"), ["naming@1: color should be PascalCase", "naming@2: Main should be snake_case"]);
});

await test("let-and-return marks a let whose name the block returns", async () => {
  assert.deepEqual(await lint("fn main(): i32 = {\n  let x = 1;\n  x\n}\n"), ["let-and-return@2: x is returned right after it is bound; return its value instead"]);
});

await test("unused-binding marks locals and parameters nothing reads", async () => {
  assert.deepEqual(await lint("fn f(a: i32, b: i32): i32 = {\n  let c = 2;\n  let _d = 3;\n  a\n}\nfn main(): i32 = f(1, 2)\n"), ["unused-binding@1: b is never read; remove it or name it _b", "unused-binding@2: c is never read; remove it or name it _c"]);
});

await test("unused-mut marks a mut name that keeps its value", async () => {
  assert.deepEqual(await lint("fn bump(mut n: i32) = { n = n + 1; }\nfn main(): i32 = {\n  let mut a = 1;\n  let mut b = 2;\n  let (mut c, mut d) = (3, 4);\n  b = a;\n  bump(mut c);\n  a + b + c + d\n}\n"), ["unused-mut@3: a keeps its value; remove its mut", "unused-mut@5: d keeps its value; remove its mut"]);
  assert.deepEqual(await lint("fn f(mut n: i32): i32 = n\nfn main(): i32 = {\n  let mut a = 1;\n  f(mut a)\n}\n"), []);
  assert.deepEqual(await lint("fn main(): i32 = {\n  let v = Vec[i32]#{1};\n  let mut Name = v;\n  Name.push(2);\n  Name[0]\n}\n"), ["naming@3: Name should be snake_case"]);
});

await test("a type error is one diagnostic at the token it names, and typed rules wait for a clean check", async () => {
  assert.deepEqual(await lint("fn main(): i32 = {\n  let y = 1;\n  z\n}\n"), ["lumo@3: unknown name z"]);
  assert.deepEqual(await lint("fn main(): i32 = {\n  let y = 1;\n  y = 2;\n  y\n}\n"), ["lumo@3: y is not declared mut, so it keeps its value; write mut y (declared at 2:3)"]);
});

await test("a syntax error is reported, and only syntax rules run", async () => {
  assert.deepEqual(await lint("fn Main( = 1\n"), ["naming@1: Main should be snake_case", "lumo@1: expected ')', found '='"]);
});

await test("unused-binding sees past a number pattern", async () => {
  assert.deepEqual(await lint("fn f(n: i32, b: i32): i32 = match n {\n  0 => 1,\n  _ => 2,\n}\nfn main(): i32 = f(1, 2)\n"), ["unused-binding@1: b is never read; remove it or name it _b"]);
});

await test("unused-binding sees past float literals and unary -", async () => {
  assert.deepEqual(await lint("fn f(x: f64, b: f64): f64 = -x * 0.5\nfn main(): f64 = f(1.5, 2)\n"), ["unused-binding@1: b is never read; remove it or name it _b"]);
});

await test("unused-binding counts what a contract or a with's fn reads", async () => {
  const unproved = "contracts cannot be proved yet, so ensures and where are not accepted";
  assert.deepEqual(await lint("fn f(a: i32, b: i32): i32\n  ensures return === a || return === 0\n= 0\nfn main(): i32 = f(1, 2)\n"), ["unused-binding@1: b is never read; remove it or name it _b"]);
  const unestablished = await lint("fn f(a: i32, b: i32): i32\n  ensures return === a\n= 0\nfn main(): i32 = f(1, 2)\n");
  assert.deepEqual(unestablished.map((found) => found.split(" at the return")[0]), ["unused-binding@1: b is never read; remove it or name it _b", "lumo@2: ensures is not established"]);
  const cap = "cap C { fn g(x: i32): i32; }\n";
  const read = "fn f(p: i32): i32 = match p {\n  m => {\n    let n = 1;\n    let _h = fn(q: i32): i32 = { with C { fn g(x: i32): i32 ensures return === q = x; }; C.g(2) };\n    with C { fn g(x: i32): i32 ensures return === n = x + m; };\n    C.g(2)\n  },\n}\nfn main(): i32 = f(1)\n";
  assert.deepEqual(await lint(`${cap}${read}`), [`lumo@5: ${unproved}`]);
  assert.deepEqual(await lint(`${cap}fn main(): i32 = {\n  let n = 1;\n  with C { fn g(x: i32): i32 = x + n; };\n  C.g(2)\n}\n`), []);
});

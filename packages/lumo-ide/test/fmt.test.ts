import { Syntax } from "#ide/syntax.ts";
import assert from "node:assert/strict";
import { format } from "#ide/fmt.ts";
import { test } from "node:test";

const formatted = (text: string): string | undefined => format(new Syntax(text));

await test("indents two spaces per bracket opened on an earlier line", () => {
  assert.equal(formatted("fn f(): i32 = {\nlet x = g(\n1,\n2);\n      x\n}\n"), "fn f(): i32 = {\n  let x = g(\n    1,\n    2);\n  x\n}\n");
});

await test("a line that starts with a closer is as deep as the line that opened it", () => {
  assert.equal(formatted("fn f() = h(fn() = {\n1\n    })\n"), "fn f() = h(fn() = {\n  1\n})\n");
});

await test("a line that starts with an operator continues the line before it", () => {
  assert.equal(formatted("fn f(): String = \"a\"\n+ \"b\"\n"), "fn f(): String = \"a\"\n  + \"b\"\n");
});

await test("a line that starts with ensures is one level under its fn", () => {
  const text = "fn f(x: i32): i32\n  ensures a: return === x,\n  ensures x === x\n  = x\n";
  assert.equal(formatted(text), text);
});

await test("an enum's variants are not continuations", () => {
  assert.equal(formatted("enum E {\n.a,\n.b,\n}\n"), "enum E {\n  .a,\n  .b,\n}\n");
});

await test("one space after , and : and none before", () => {
  assert.equal(formatted("fn f(a :i32,b:i32 ): i32 = a\n"), "fn f(a: i32, b: i32 ): i32 = a\n");
});

await test("trailing spaces go and the file ends in one line break", () => {
  assert.equal(formatted("fn f() = ()   \n\n\n"), "fn f() = ()\n");
  assert.equal(formatted("// a  \nfn f() = () // b \t\n"), "// a\nfn f() = () // b\n");
});

await test("comments and strings stay as written", () => {
  const text = "// a  ,b\nfn f(): String = \"x ,y\" /*  c :d */\n";
  assert.equal(formatted(text), text);
});

await test("a file with syntax errors is not formatted", () => {
  assert.equal(formatted("fn f( = 1\n"), undefined);
});

await test("formatting twice gives what formatting once gave", () => {
  const once = formatted("fn f(a:Bool)={\nmatch a {\nBool.true=>2,\n_=>\n3,\n}\n}\n") ?? "";
  assert.equal(formatted(once), once);
});

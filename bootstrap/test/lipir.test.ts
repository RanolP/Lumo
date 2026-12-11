import type { LipirFunction, Program, Stmt, Type } from "#src/lipir/syntax.ts";
import assert from "node:assert/strict";
import { check } from "#src/lipir/check.ts";
import { print } from "#src/lipir/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLipir } from "#src/lipir/lipir.ts";
import { toLtir } from "#src/compile.ts";

const core = await readCoreModules();
const mapSource = "enum List[T] { .nil, .cons(T, List[T]) }\nfn map[T, U](xs: List[T], f: box fn (T) -> U): List[U] = match xs { List.nil => List.nil, List.cons(x, rest) => List.cons(f(x), map(rest, f)) }\nfn main(): usize = 1\n";
const unit: Type = { kind: "record", items: [] };

// A program of one function main with the given body, returning unit unless told otherwise.
const only = (body: readonly Stmt[], result: Type = unit): Program => {
  const main: LipirFunction = { name: "main", typeParameters: [], evidence: { name: "e", type: { kind: "keyed", entries: [] } }, parameters: [], result, aborts: false, body };
  return { types: [], caps: [], functions: [main], exports: new Map([["main", "main"]]) };
};

await test("a self call under a constructor projects to a loop that fills the previous cell's hole with a cell built in the one it unrolled", () => {
  const lipir = toLipir(toLtir(mapSource, "lumo", { moduleName: "demo", core }));
  const map = lipir.functions.find(({ name }) => name === "_L4demo3map");
  assert.ok(map);
  const text = print({ ...lipir, functions: [map] });
  assert.doesNotMatch(text, /call !?_L4demo3map/u);
  assert.match(text, /[=] unroll parameter_\d+ reuse (?<token>token_\d+);[\s\S]*let (?<cell>cell_\d+): _L4demo4List\[_V1\] = new\[_L4demo4List\[_V1\]\] \(`demo#List\.cons`, \w+, _\) reusing \k<token> in evidence_\d+;\n\s+fill (?<hole>hole_\d+) with \k<cell>;\n\s+\k<hole> = &\k<cell>\.2;/u);
});

await test("the LIPIR checker accepts a recursive cell of the right variant and rejects one missing a field", () => {
  const list: Type = { kind: "cell", name: "l", body: { kind: "union", items: [{ kind: "tag", value: "nil" }, { kind: "record", items: [{ kind: "tag", value: "cons" }, { kind: "int", name: "i32" }, { kind: "var", name: "l" }] }] } };
  const [cons, one] = [{ kind: "tag", value: "cons" } as const, { kind: "int", value: "1", type: "i32" } as const];
  const nil = { kind: "new", type: list, value: { kind: "tag", value: "nil" } } as const;
  check(only([{ kind: "return", value: { kind: "new", type: list, value: { kind: "record", items: [cons, one, nil] } } }], list));
  assert.throws(() => check(only([{ kind: "return", value: { kind: "new", type: list, value: { kind: "record", items: [cons, one] } } }], list)), /main: a new cell's value has type \(`cons`, i32\)/u);
});

await test("the LIPIR checker rejects a variable read outside its block, a continue outside its loop and a misfit return", () => {
  const tagA = { kind: "tag", value: "a" } as const;
  assert.throws(() => check(only([{ kind: "loop", label: "l", body: [{ kind: "let", name: "x", type: unit, value: { kind: "record", items: [] } }, { kind: "break", label: "l" }] }, { kind: "return", value: { kind: "var", name: "x" } }])), /x is not in scope/u);
  assert.throws(() => check(only([{ kind: "continue", label: "l" }])), /continue l outside its loop/u);
  assert.throws(() => check(only([{ kind: "return", value: tagA }])), /returned value has type `a`, expected \(\)/u);
});

import assert from "node:assert/strict";
import { check } from "#src/lipir/check.ts";
import { print } from "#src/lipir/print.ts";
import { project } from "#src/lipir/project.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCoreModules();

await test("a self call under a constructor projects to a loop that fills the previous cell's hole", () => {
  const source = "enum List[T] { .nil, .cons(T, List[T]) }\nfn map[T, U](xs: List[T], f: box fn (T) -> U): List[U] = match xs { List.nil => List.nil, List.cons(x, rest) => List.cons(f(x), map(rest, f)) }\nfn main(): usize = 1\n";
  const lipir = project(toLtir(source, "lumo", { moduleName: "demo", core }));
  const map = lipir.functions.find(({ name }) => name === "map");
  assert.ok(map);
  const text = print({ functions: [map], exports: new Map() });
  assert.doesNotMatch(text, /call !?map/u);
  assert.match(text, /new \(`demo#List\.cons`, \w+, _\);\n\s+fill (?<hole>hole_\d+) with cell_\d+;\n\s+\k<hole> = &cell_\d+\.2;/u);
});

await test("the LIPIR checker rejects a variable read outside its block and a continue outside its loop", () => {
  const escaped = { name: "main", evidence: "e", parameters: [], body: [{ kind: "loop", label: "l", body: [{ kind: "let", name: "x", value: { kind: "tag", value: "a" } }, { kind: "break", label: "l" }] }, { kind: "return", value: { kind: "var", name: "x" } }] } as const;
  assert.throws(() => check({ functions: [escaped], exports: new Map() }), /x is not in scope/u);
  const stray = { name: "main", evidence: "e", parameters: [], body: [{ kind: "continue", label: "l" }] } as const;
  assert.throws(() => check({ functions: [stray], exports: new Map() }), /continue l outside its loop/u);
});

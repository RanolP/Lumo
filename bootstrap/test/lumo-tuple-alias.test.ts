import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import assert from "node:assert/strict";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { parse } from "#src/lumo/parse.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";
import { typeName } from "#src/lumo/typing/types.ts";

const core = await readCore();

const check = (source: string): ElaboratedModule => elaborate(parse(source), { defaultInteger: { kind: "integer", name: "i32" } });
const rejects = (source: string, message: Readonly<RegExp>): void => { assert.throws(() => check(source), message); };

await test("tuple positions reject indices outside their arity", () => {
  rejects("fn run(): i32 = (1,).1", /tuple position 1 out of range for arity 1/u);
});
await test("let rejects variant patterns including variants nested in tuples", () => {
  rejects("enum E { .v, .w } fn run() = { let E.v = E.v; }", /variant pattern of an enum with more than one variant is not allowed in let/u);
  rejects("enum E { .v, .w } fn run() = { let (E.v,) = (E.v,); }", /variant pattern of an enum with more than one variant is not allowed in let/u);
});
await test("directly recursive aliases are rejected even when unused", () => {
  rejects("type Loop = (i32, Loop)", /recursive type alias Loop/u);
});
await test("mutually recursive aliases are rejected even when unused", () => {
  rejects("type First[A] = Second[A] type Second[A] = (A, First[A])", /recursive type alias First/u);
});
await test("tuple exhaustiveness retains the missing nested variant", () => {
  rejects("enum E { .a, .b } fn run(t: (i32, E)) = match t { (_, E.a) => () }", /non-exhaustive match; missing case: \(_, E\.b\)/u);
});
await test("aliases expand transparently through nested generic tuple and callback types", () => {
  const module = check("type Pair[A] = (A, A) type Point = Pair[i64] type Cb[A] = box fn(A) -> A fn same(p: Point): (i64, i64) = p fn cb(f: Cb[i64]): box fn(i64) -> i64 = f");
  assert.equal(typeName(module.functions[0].signature.result), "(i64, i64)");
  assert.equal(typeName(module.functions[1].signature.result), "box fn(i64) -> i64");
});

await test("tuple commas distinguish unit, grouping, singleton and longer expressions", () => {
  const source = "fn unit() = () fn group(): i64 = (1) fn single(): (i64,) = (1,) fn pair(): (i64, i64) = (1, 2) fn trailing(): (i64, i64) = (1, 2,)";
  assert.deepEqual(check(source).functions.map((fn) => typeName(fn.body.type)), ["()", "i64", "(i64,)", "(i64, i64)", "(i64, i64)"]);
});
await test("alias types distinguish grouping, singleton and trailing commas", () => {
  for (const [source, kind] of [["()", "unitType"], ["(i64)", "nameType"], ["(i64,)", "tupleType"], ["(i64, i64,)", "tupleType"]]) {
    const [node] = parse(`type T = ${source}`).declarations;
    assert.equal(node.kind, "aliasDeclaration");
    assert.equal(node.type.kind, kind);
  }
  const [node] = parse("type Pair[A] = (A, A)").declarations;
  assert.equal(node.kind, "aliasDeclaration");
  assert.equal(node.typeParameters[0].name, "A");
});

const incremented = 42;
await Promise.all(([
  ["grouped let patterns bind scalar values", "fn main(): i32 = { let (x) = 41; x + 1 }", incremented],
  ["singleton tuple let patterns require a comma", "fn main(): i32 = { let (x,) = (41,); x + 1 }", incremented],
  ["grouped match patterns accept scalar scrutinees", "fn main(): i32 = match 1 { (x) => x }", 1],
] as const).map(async ([name, source, expected]) => {
  await test(name, async () => {
    const code = emit(toLtir(source, "lumo", { core, moduleName: "pattern-grouping" }), { root: "pattern-grouping" });
    const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
    assert.notEqual(module, undefined);
    assert.equal(module?.main(() => ({})), expected);
  });
}));
await test("tuple pattern delimiters preserve unit and rest patterns", () => {
  check("fn unit() = { let () = (); } fn rest() = { let (..) = (1,); } fn tail(): i32 = { let (x, ..) = (42, ()); x }");
  rejects("fn main(): i32 = { let (x) = (41,); x }", /type mismatch/u);
});

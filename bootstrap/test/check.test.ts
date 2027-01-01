import { allocDeclarations, run } from "./program.ts";
import assert from "node:assert/strict";
import { check } from "#src/typing/program.ts";
import { noAliases } from "#src/types/normalize.ts";
import { parse } from "#src/parse.ts";
import { readFile } from "node:fs/promises";
import { sameEffects } from "#src/effects/reference.ts";
import { test } from "node:test";

await test("check accepts aliases, mu roll/unroll, bundles, and mutual top-level recursion", async () => {
  const names = ["hello", "list", "loop", "with", "handler-reuse", "mutual"];
  const examples = await Promise.all(names.map(async (name) => ({ name, source: await readFile(new URL(`../examples/${name}.ltir`, import.meta.url), "utf8") })));
  for (const { name, source } of examples) {
    assert.doesNotThrow(() => { check(parse(source)); }, name);
  }
});

await test("check rejects a located non-exhaustive match", async () => {
  const source = await readFile(new URL("fixtures/type-error.ltir", import.meta.url), "utf8");
  assert.throws(() => { check(parse(source)); }, /5:10: non-exhaustive match/u);
});

// Regression: a case returning one variant set the match's type, so a later case returning the whole union was rejected.
await test("a later match case widens the result type an earlier case narrowed to one variant", () => {
  const source = "type O = `none` | (`some`, `a`)\nfn widen(x: O): return O := x match { case (`some`, o) => return (`some`, o), case `none` => return `none` }";
  assert.doesNotThrow(() => { check(parse(source)); });
  assert.throws(() => { check(parse("fn bad(x: `a` | `b`): return `a` := x match { case `a` => return `a`, case `b` => return `b` }")); }, /type mismatch/u);
});

await test("using a name twice without dup is rejected", () => {
  const source = "fn bad(x: `x`): return (`x`, `x`) := return (x, x)";
  assert.throws(() => { check(parse(source)); }, /linear value 'x' must be consumed exactly once, found 2 uses/u);
});

await test("an unused let binding is rejected as a leak", () => {
  const source = "fn bad(): return () := let x = return () in return ()";
  assert.throws(() => { check(parse(source)); }, /linear value 'x' is never consumed/u);
});

await test("a match branch that does not consume a binding is rejected", () => {
  const source = "fn bad(x: (), choice: `use` | `skip`): return () := choice match { case `use` => let _ = drop x in return (), case `skip` => return () }";
  assert.throws(() => { check(parse(source)); }, /linear value 'x' is never consumed/u);
});

await test("dup binds a fresh name and both are consumed exactly once", () => {
  const source = "fn pair(x: String): return (String, String) := let y = dup x in return (y, x)";
  assert.doesNotThrow(() => { check(parse(source)); });
});

await test("check reports unsupported non-star kinds", () => {
  const source = "fn bad[F: * -> *](x: `x`): return `x` := return x";
  assert.throws(() => { check(parse(source)); }, /unsupported kind annotation '\* -> \*'/u);
});

// Regression: the parser moved the effects of an inline `thunk fn {E} (A) -> R` onto the function, so the alias spelling was a different type.
// The effect set now lives on the function inside the thunk, so an alias carrying it and the inline spelling are one type.
await test("a thunk's capability parameters read the same through an alias and inline", () => {
  const declarations = "cap Log { `log`: fn () -> return () } type Cb = fn {l: Log} () -> return () ";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn take(g: thunk Cb): return () := let _ = drop g in return () fn id(f: thunk fn {l: Log} () -> return ()): return () := take(f)`)); });
  assert.doesNotThrow(() => { check(parse(`${declarations}fn take(g: thunk fn {l: Log} () -> return ()): return () := let _ = drop g in return () fn id(f: thunk Cb): return () := take(f)`)); });
});

// Regression: a thunk body that performs through a capability it captured before producing a function was rejected, as if the capability belonged to the produced function.
await test("a thunk body may perform a captured capability before producing a function", () => {
  const source = "cap Fail { `fail`: fn () -> return String } fn main {f: Fail, Alloc} (): return String := let t = return thunk { let x = perform f`fail`() in let _ = drop x in fn(): return String := return `ok` } in {force t}()";
  assert.doesNotThrow(() => { check(parse(source + allocDeclarations)); });
});

// A direct thunk function captures enclosing capability variables, while its own requirements remain in its type.
await test("a thunk function captures outer capabilities but retains its own requirements", async () => {
  const declarations = "cap Fail { `fail`: fn () -> return String } fn use(f: thunk fn () -> return ()): return () := let _ = drop f in return () ";
  assert.throws(() => { check(parse(`${declarations}fn main (): return () := use(thunk { fn {l: Fail} (): return () := let x = perform l\`fail\`() in let _ = drop x in return () })`)); }, /type mismatch/u);
  let calls = 0;
  const source = "cap Log { `log`: fn () -> return () } fn main {Log, Alloc} (): return () := let f = return thunk { fn (): return () := perform Log`log`() } in {force f}()";
  await run(source + allocDeclarations, () => ({ Log: { log: (): readonly [] => { calls += 1; return []; } } }));
  assert.equal(calls, 1);
});

await test("a thunk function captures an unnamed Add instance and its explicit Trap argument", async () => {
  const source = "cap Trap { `trap`: fn () -> return ! } cap IntAdd[L, R, O] { `trapping_add`: fn {Trap} (L, R) -> return O } fn main {IntAdd[i32, i32, i32], t: Trap, Alloc} (): return i32 := let f = return thunk {fn (x: i32): return i32 := perform IntAdd[i32, i32, i32]`trapping_add` {Trap: t}(x, {`1`}: i32)} in {force f}({`41`}: i32)";
  const expected = 42;
  assert.equal(await run(source + allocDeclarations, () => ({})), expected);
});

await test("a handler clause captures an enclosing unnamed requirement at creation", async () => {
  let calls = 0;
  const source = "cap Log { `log`: fn () -> return () } cap Run { `run`: fn () -> return () } fn main {Log, Alloc} (): return () := with {{r: Run} = handler[()] { Run {`run`: fn (): return () := perform Log`log`()} }} in perform r`run`()";
  await run(source + allocDeclarations, () => ({ Log: { log: (): readonly [] => { calls += 1; return []; } } }));
  assert.equal(calls, 1);
});

// Regression: effect sets were keyed in written order, so a polymorphic {B, A} function did not equal {A, B}.
await test("function effect sets compare as sets", () => {
  const source = "cap A { `a`: fn () -> return () } cap B { `b`: fn () -> return () } type P = forall T. fn {a: A, b: B} (T) -> return T fn use(f: thunk P): return () := let _ = drop f in return () fn id[T] {b: B, a: A} (x: T): return T := return x fn main (): return () := use(id)";
  assert.doesNotThrow(() => { check(parse(source)); });
  const log = { kind: "capability", capability: "Log", loc: { line: 1, column: 1 } } as const;
  assert.ok(sameEffects(noAliases, [log, log], [log]));
});

// Regression: describe printed alias expansions, so `thunk F` (F = fn {Log} () -> return ()) and the different type `thunk fn {Log} () -> return ()` read the same in errors.
await test("an alias-typed thunk and an inline thunk with the same text are told apart in errors", () => {
  const source = "cap Log { `log`: fn () -> return () } type F = fn {l: Log} () -> return () fn use(f: thunk F): return () := let _ = drop f in return () fn pass(g: thunk fn {m: Log} () -> return ()): return () := use(g)";
  assert.throws(() => { check(parse(source)); }, /type mismatch: expected thunk F at \{@1\}, found thunk fn \{m: Log\} \(\) -> return \(\) at \{@1\}/u);
});

// Regression: only top-level results were checked, so a local fn could give a never-returning body the value type String.
await test("a local fn result must be a computation type", () => {
  const source = "fn f(): return () := let t = return thunk fn(x: String): String := let _ = drop x in with { j = join () := jump j() } in jump j() in let _ = drop t in return ()";
  assert.throws(() => { check(parse(source)); }, /1:58: a function result must be a computation type/u);
});

await test("LTIR rejects re-binding an in-scope name", () => {
  const source = "fn bad(x: `x`): return `x` := let x = return x in return x";
  assert.throws(() => { check(parse(source)); }, /name 'x' is already bound; LTIR names are SSA/u);
});

await test("LTIR accepts the same name in sibling match branches", () => {
  const source = "fn choose(x: (`a`, `x`) | (`b`, `x`)): return `x` := x match { case (`a`, value) => return value, case (`b`, value) => return value }";
  assert.doesNotThrow(() => { check(parse(source)); });
});

await test("a union of tags with discriminants holds only such tags, each with its own value", () => {
  assert.doesNotThrow(() => { check(parse("type S = `m#S.a=-1` | `m#S.b=0`\nfn f(s: S): return S := return s")); });
  assert.throws(() => { check(parse("type S = `m#S.a=-1` | `m#S.b`")); }, /holds only such tags/u);
  assert.throws(() => { check(parse("type T = `m#S.a=0` | `1`\ntype S = `m#S.b=1` | T")); }, /holds only such tags/u);
  assert.throws(() => { check(parse("type S = `m#S.a=1` | `m#S.b=1`")); }, /tags `m#S\.a=1` and `m#S\.b=1` have the same discriminant/u);
  assert.throws(() => { check(parse("type S = `m#S.a=2147483648` | `m#S.b=0`")); }, /does not fit i32/u);
});

// An alias stands for a type written elsewhere, which is not wrong by itself, so the use that makes it wrong has the error.
await test("what is wrong only where an alias is used is told there", () => {
  assert.throws(() => { check(parse("cap Log { `log`: fn () -> return () }\ntype Job = fn {Log} () -> return ()\n\nfn f (k: thunk Job): return () := return ()")); }, /4:16: a thunk type needs each capability named/u);
  assert.throws(() => { check(parse("type Low = `m#S.a=1` | `m#S.b=2`\ntype High = `m#T.a=1` | `m#T.b=3`\n\ntype Both = Low | High")); }, /4:19: tags `m#S\.a=1` and `m#T\.a=1` have the same discriminant/u);
  assert.throws(() => { check(parse("type A = B\ntype B = A")); }, /1:10: type alias expansion is too deep/u);
  assert.throws(() => { check(parse("type Num = `m#S.a=1` | `m#S.b=2`\ntype Plain = `x` | `y`\nfn f (k: Num | Plain): return () := return ()")); }, /3:16: a union with a tag that has a discriminant holds only such tags/u);
});

import assert from "node:assert/strict";
import { check } from "#src/typing/program.ts";
import { effectKey } from "#src/types/equivalence.ts";
import { parse } from "#src/parse.ts";
import { readFile } from "node:fs/promises";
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

// Regression: the parser moved the effects of an inline `thunk {E} (A) -> R` onto the function, so the alias spelling was a different type.
await test("a thunk's effect set reads the same through an alias and inline", () => {
  const declarations = "cap Log { `log`: () -> return () } type Cb = () -> return () ";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn id(f: thunk {Log} () -> return ()): return thunk {Log} Cb := return f`)); });
  assert.doesNotThrow(() => { check(parse(`${declarations}fn id(f: thunk {Log} Cb): return thunk {Log} () -> return () := return f`)); });
});

// Regression: an inline `thunk {Fail} () -> R` read Fail as the call's, so a thunk body performing Fail before producing the function was rejected.
await test("a thunk body may perform its thunk's effects before producing a function", () => {
  for (const parameter of ["thunk {Fail} () -> return String", "thunk {Fail} Cb"]) {
    const source = `cap Fail { \`fail\`: () -> return String } type Cb = () -> return String fn use {Fail} (f: ${parameter}): return String := {force f}() fn main {Fail} (): return String := use(thunk { let x = perform Fail\`fail\`() in let _ = drop x in fn(): return String := return \`ok\` })`;
    assert.doesNotThrow(() => { check(parse(source)); }, parameter);
  }
});

// Regression: a function whose call performs Fail passed where only the force may use Fail; the call has no Fail and would leak the effect.
await test("an effectful function is rejected where the thunk's function type is pure", () => {
  const declarations = "cap Fail { `fail`: () -> return String } fn use(f: thunk {Fail} () -> return ()): return () := let _ = drop f in return () ";
  assert.throws(() => { check(parse(`${declarations}fn main {Fail} (): return () := use(thunk { fn {Fail} (): return () := let x = perform Fail\`fail\`() in let _ = drop x in return () })`)); }, /type mismatch/u);
  assert.throws(() => { check(parse(`${declarations}fn main {Fail} (): return () := use(thunk { fn (): return () := let x = perform Fail\`fail\`() in let _ = drop x in return () })`)); }, /capability 'Fail' is not available/u);
});

// Regression: effect sets were keyed in written order, so a polymorphic {B, A} function did not equal {A, B}.
await test("function effect sets compare as sets", () => {
  const source = "cap A { `a`: () -> return () } cap B { `b`: () -> return () } type P = forall T. {A, B} (T) -> return T fn use(f: thunk P): return () := let _ = drop f in return () fn id[T] {B, A} (x: T): return T := return x fn main (): return () := use(id)";
  assert.doesNotThrow(() => { check(parse(source)); });
  const log = { kind: "capability", capability: "Log", loc: { line: 1, column: 1 } } as const;
  assert.equal(effectKey([log, log]), effectKey([log]));
});

// Regression: `Cb{Log}` must expand to `{Log} () -> return ()`, not leave the row parameter unbound.
await test("an alias effect parameter given a concrete capability fixes the callback's effect set", () => {
  const declarations = "cap Log { `log`: () -> return () }\ncap Fail { `fail`: () -> return () }\ntype Cb{..e} = {..e} () -> return ()\nfn use(f: thunk Cb{Log}): return () := let _ = drop f in return ()\n";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn logged {Log} (): return () := perform Log\`log\`()\nfn main (): return () := use(logged)`)); });
  assert.throws(() => { check(parse(`${declarations}fn failing {Fail} (): return () := perform Fail\`fail\`()\nfn main (): return () := use(failing)`)); }, /6:30: type mismatch: expected thunk Cb\{Log\}, found thunk \{Fail\} \(\) -> return \(\)/u);
});

// Regression: a row inside an alias's effect argument in an operation type must take the perform site's effects, and the alias body's own Log merges with the argument's.
await test("a row variable passed to an alias is instantiated at the perform site", () => {
  const declarations = "cap Log { `log`: () -> return () }\ncap Fail { `fail`: () -> return () }\ntype LogAnd{..e} = {Log, ..e} () -> return ()\ncap Each { `each`: {..e} (f: thunk LogAnd{Log, ..e}) -> return () }\nfn both {Log, Fail} (): return () := let _ = perform Log`log`() in perform Fail`fail`()\n";
  const each = "with handler[()] { Each { `each`: fn {..e} (f: thunk LogAnd{Log, ..e}): return () := let _ = drop f in return () } } in with handler[()] { Log { `log`: fn(): return () := return () } } in ";
  const fail = "with handler[()] { Fail { `fail`: fn(): return () := return () } } in ";
  assert.doesNotThrow(() => { check(parse(`${declarations}fn main (): return () := ${each}${fail}perform Each\`each\`(both)`)); });
  assert.throws(() => { check(parse(`${declarations}fn main (): return () := ${each}perform Each\`each\`(both)`)); }, /type mismatch: expected thunk LogAnd\{Log, Each\}, found thunk \{Log, Fail\} \(\) -> return \(\)/u);
});

// Regression: a missing or extra effect set argument would otherwise leave a row unbound or be silently ignored.
await test("an alias effect set argument count must match its declaration", () => {
  assert.throws(() => { check(parse("type Cb{..e} = {..e} () -> return ()\nfn use(f: thunk Cb): return () := let _ = drop f in return ()")); }, /type 'Cb' expects 1 effect set argument\(s\), found 0/u);
  assert.throws(() => { check(parse("type P = () -> return ()\nfn use(f: thunk P{}): return () := let _ = drop f in return ()")); }, /type 'P' expects 0 effect set argument\(s\), found 1/u);
});

// Regression: a row the alias body leaves free was captured by an argument row of the same name, so `H{..f}` wrongly equalled a type whose rows are all `..f`.
await test("an alias effect argument does not capture a row the alias body leaves free", () => {
  const source = "type H{..e} = {..f} (thunk {..f} () -> return (), thunk {..e} () -> return ()) -> return ()\ntype G = {..f} (thunk {..f} () -> return (), thunk {..f} () -> return ()) -> return ()\nfn id {..f} (k: thunk H{..f}): return thunk G := return k";
  assert.throws(() => { check(parse(source)); }, /3:50: type mismatch: expected return thunk G, found return thunk H\{\.\.f\}/u);
});

// Regression: describe printed alias expansions, so `thunk F` (F = {Log} () -> return ()) and the different type `thunk {Log} () -> return ()` read the same in errors.
await test("an alias-typed thunk and an inline thunk with the same text are told apart in errors", () => {
  const source = "cap Log { `log`: () -> return () } type F = {Log} () -> return () fn use(f: thunk F): return () := let _ = drop f in return () fn pass(g: thunk {Log} () -> return ()): return () := use(g)";
  assert.throws(() => { check(parse(source)); }, /type mismatch: expected thunk F, found thunk \{Log\} \(\) -> return \(\)/u);
});

// Regression: only top-level results were checked, so a local fn could give a never-returning body the value type String.
await test("a local fn result must be a computation type", () => {
  const source = "fn f(): return () := let t = return thunk fn(x: String): String := let _ = drop x in join j() := jump j() in jump j() in let _ = drop t in return ()";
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

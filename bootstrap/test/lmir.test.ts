import { allocDeclarations } from "./program.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { parseLmir } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const lowerSource = (source: string): string => print(toLtir(source, "lmir"));
// The optimizer (ltir.typ, 최적화) substitutes a let of a value and removes one nobody uses, so an input whose lowering a test pins binds its
// Names as parameters, performs or matches, which stay.

await test("LMIR rejects explicit dup", () => {
  assert.throws(() => parseLmir("fn bad(x: String): return () := let _ = dup x in return ()"), /1:41: expected .*, found 'dup'/u);
});

await test("lowering dups before each non-last use", () => {
  const source = lowerSource("fn triple(x: String): return (String, String, String) := return (x, x, x)");
  assert.equal(source, "fn triple (%0: String): return (String, String, String) :=\n  let %1 = dup { %0 } in let %2 = dup { %0 } in return { (%1, %2, %0) }\n");
});

// Regression: each name's copies were hoisted on its own pass, so y's copy ran before x's although x's use comes first.
await test("hoisted dup copies of two names run in use-site order", () => {
  const source = lowerSource("fn pairs(x: String, y: String): return (String, String, String, String) := return (x, y, x, y)");
  assert.equal(source, "fn pairs (%0: String, %1: String): return (String, String, String, String) :=\n  let %2 = dup { %0 } in let %3 = dup { %1 } in return { (%2, %3, %0, %1) }\n");
});

await test("LMIR drops an unused value and produces valid LTIR", () => {
  const source = lowerSource("fn ignore(x: String): return () := return ()");
  assert.match(source, /drop \{ %0 \}/u);
});

await test("LMIR drops an outer binding at the start of a match branch that does not use it", () => {
  const source = lowerSource("fn choose(x: String, choice: `use` | `skip`): return String := choice match { case `use` => return x, case `skip` => return `none` }");
  assert.match(source, /case `skip` => let _ = drop \{ %0 \}/u);
});

await test("a fn parameter shadowing an outer binding does not count as a capture", () => {
  const source = lowerSource("fn shadow(x: String): return String := let f = return thunk fn(x: String): return String := return x in {force f}(`hi`)");
  assert.match(source, /let _ = drop \{ %0 \} in let %1/u);
});

await test("lowering renames binders to de Bruijn levels", () => {
  const source = lowerSource(`cap Get { \`get\`: fn (String) -> return String } fn levels {g: Get, Alloc} (first: String, second: String): return (thunk fn(String) -> return String at {Alloc}, String) := let local = perform g\`get\`(first) in let f = return thunk fn(inner: String): return String := return local in let ignored = perform g\`get\`(second) in return (f, local)${allocDeclarations}`);
  assert.equal(source.split("\n\n")[1], "fn levels {g: Get, Alloc} (%0: String, %1: String): return (thunk fn (String) -> return String at {Alloc}, String) :=\n  let %2 = perform g`get`({ %0 }) in let %3 = let %5 = dup { %2 } in return { thunk { fn (%3: String): return String := let _ = drop { %3 } in return { %5 } } } in let %4 = perform g`get`({ %1 }) in let _ = drop { %4 } in return { (%3, %2) }");
});

await test("a match pattern shadowing an outer binding lowers and passes check", () => {
  const source = "type C = (`a`) | (`b`, String)\nfn f(x: String, c: C): return String := c match { case (`a`) => return x, case (`b`, x) => return x }";
  assert.doesNotThrow(() => lowerSource(source));
});

await test("LMIR reserves de Bruijn level names for lowering", () => {
  assert.throws(() => parseLmir("fn bad(%0: String): return String := return %0"), /1:8: expected '\)', found a byte no token matches/u);
});

type Ltir = ReturnType<typeof toLtir>;
// The names owed at the effect that a declaration's first let binds.
const firstLetOwed = (ltir: Ltir, name: string, kind: "call" | "perform"): unknown => {
  const declaration = ltir.declarations.find((candidate) => candidate.kind === "functionDeclaration" && candidate.name === name);
  assert.equal(declaration?.kind, "functionDeclaration");
  assert.equal(declaration.body.kind, "let");
  assert.equal(declaration.body.value.kind, kind);
  return declaration.body.value.abortOwed;
};

await test("abort drops owed bindings through an intermediate function", async () => {
  const source = "cap Fail { `fail`: fn! () -> return String } fn! h {f: Fail} (held: String): return String := let result = perform f`fail`() in return held fn! g {f: Fail} (held: String): return String := let result = h {f: f} (`inner`) in return held fn main(): return String := with { {c1: Fail} = handler[String] { Fail { `fail`: fn!(): return String := abort `aborted` } } } in g {f: c1} (`held`)";
  const ltir = toLtir(source, "lmir");
  assert.deepEqual(firstLetOwed(ltir, "g", "call"), ["%0"]);
  assert.deepEqual(firstLetOwed(ltir, "h", "perform"), ["%0"]);
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(emit(ltir))}`);
  assert.ok(module);
  assert.equal(module.main(() => ({})), "aborted");
});

const owedOf = (source: string): { force: unknown; call: unknown } => {
  const use = toLtir(source, "lmir").declarations.find((declaration) => declaration.kind === "functionDeclaration" && declaration.name === "use");
  assert.equal(use?.kind, "functionDeclaration");
  let step = use.body;
  while (step.kind === "let" && step.value.kind !== "call") {step = step.body;}
  assert.equal(step.kind, "let");
  assert.equal(step.value.kind, "call");
  assert.equal(step.value.callee.kind, "force");
  return { force: step.value.callee.abortOwed, call: step.value.abortOwed };
};

// Regression: with the thunk's effects moved onto the function, an abort from the thunk body would be cleaned up at the call, after the force had leaked.
// The thunk body aborts through a capability it captured, so the abort comes from the force; a function's named capability aborts from the call. A thunk the callee received may abort too, whatever its caller captured, so its force owes as well.
// The forced function's type is fn!, so its call owes too: another thunk of the same type may abort from the call.
await test("abort cleanup sits on the force for a thunk body and on the call for function effects", () => {
  assert.deepEqual(owedOf(`cap Fail { \`fail\`: fn! () -> return String } ${allocDeclarations} fn! use {u: Fail, Alloc} (held: String, pick: \`a\` | \`b\`): return String := let f = pick match { case \`a\` => return thunk { let _ = perform u\`fail\`() in fn(): return String := return \`ok\` }, case \`b\` => return thunk { let _ = perform u\`fail\`() in fn(): return String := return \`no\` } } in let r = {force f}() in return held fn main {Alloc} (): return String := with { {c2: Fail} = handler[String] { Fail { \`fail\`: fn!(): return String := abort \`aborted\` } } } in use {u: c2} (\`h\`, \`a\`)`), { force: ["%0"], call: ["%0"] });
  assert.deepEqual(owedOf("cap Fail { `fail`: fn! () -> return String } type F = fn! {l: Fail} () -> return String fn! use {u: Fail} (held: String, f: thunk F): return String := let r = {force f} {l: u} () in return held fn! boom {l: Fail} (): return String := perform l`fail`() fn main (): return String := with { {c3: Fail} = handler[String] { Fail { `fail`: fn!(): return String := abort `aborted` } } } in use {u: c3} (`h`, boom)"), { force: ["%0"], call: ["%0"] });
});

await test("lowering keeps capability arguments in the capability namespace", () => {
  const source = "cap Log { `get`: fn () -> return String } fn read {log: Log} (): return String := perform log`get`() fn main (): return String := let log = return `x` in with { {log: Log} = handler[String] { Log { `get`: fn(): return String := return `named` } } } in read {log: log} ()";
  assert.doesNotThrow(() => { toLtir(source, "lmir"); });
});

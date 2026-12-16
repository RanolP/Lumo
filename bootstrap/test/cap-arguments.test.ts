import type { Capture, EffectReference, Type } from "#src/syntax.ts";
import { assignable, capabilityId, sameType } from "#src/types/equivalence.ts";
import { checked, lines, run } from "./program.ts";
import type { Aliases } from "#src/types/declarations.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sameEffects } from "#src/effects/reference.ts";
import { test } from "node:test";

// Runs a fixture on the JavaScript target and gives main's result a line each.
const printed = async (fixture: string): Promise<readonly string[]> => {
  const source = await readFile(new URL(`fixtures/${fixture}.ltir`, import.meta.url), "utf8");
  return lines(await run(source));
};

await test("performing Raise[String] with an i64 argument is a type mismatch", () => {
  const source = "cap Raise[E] { `raise`: fn (E) -> return i64 } fn main {Raise[String]} (n: i64): return i64 := perform Raise[String]`raise`(n)";
  assert.throws(() =>{  checked(source); }, /type mismatch: expected String, found i64/u);
  checked(source.replace("{Raise[String]} (n: i64)", "{Raise[i64]} (n: i64)").replace("perform Raise[String]", "perform Raise[i64]"));
});

await test("a cap written with the wrong number of type arguments is rejected with the expected count", () => {
  const declarations = "cap Raise[E] { `raise`: fn (E) -> return i64 } cap Log { `log`: fn (String) -> return () } ";
  assert.throws(() =>{  checked(`${declarations}fn f {Raise} (): return () := return ()`); }, /1:\d+: capability 'Raise' expects 1 type argument\(s\), found 0/u);
  assert.throws(() =>{  checked(`${declarations}fn f {Log[i64]} (): return () := return ()`); }, /1:\d+: capability 'Log' expects 0 type argument\(s\), found 1/u);
  checked(`${declarations}fn f {Raise[i64], Log} (): return () := return ()`);
});

await test("Raise[String] beside Raise[i64] makes them different effects", () => {
  const declarations = `cap Raise[E] { \`raise\`: fn (E) -> return i64 }
fn k {Raise[String], Raise[i64]} (): return i64 := perform Raise[i64]\`raise\`(\`1\`)
`;
  checked(`${declarations}fn main {Raise[String], Raise[i64]} (): return i64 := k()`);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Raise[String]} (): return i64 := k()`); },
    /capability 'Raise\[i64\]' required by call is not available/u,
  );
});

await test("the spec's Each[Item] cap takes a callback alias at its type argument", () => {
  const declarations = `type Cb[A] = fn {Log} (A) -> return ()
cap Log { \`log\`: fn (String) -> return () }
cap Each[Item] { \`each\`: fn {Log} (f: Cb[Item]) -> return () }
fn logs {Log} (s: String): return () := perform Log\`log\`(s)
fn counts {Log} (n: i64): return () := let _ = drop n in return ()
`;
  const each = "Each[String] { `each`: fn {Log} (f: Cb[String]): return () := f(`item`) }";
  checked(`${declarations}fn main {Log} (): return () := with { {e: Each[String]} = handler[()] { ${each} } } in perform e\`each\`(logs)`);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Log} (): return () := with { {e: Each[String]} = handler[()] { ${each} } } in perform e\`each\`(counts)`); },
    /type mismatch/u,
  );
});

// Regression: `..e` once named an effect row variable; effect sets now hold only caps, so it is a parse error.
await test("an effect set rejects a row variable", async () => {
  const source = await readFile(new URL("fixtures/rejected-effect-row-variable.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /2:12: expected '\}', found '\.'/u);
});

// Regression: an unnamed capability in a thunk type read as a callback that takes whatever the caller has; thunks take only named capability parameters.
await test("a thunk type needs each capability named", () => {
  assert.throws(() => { checked("cap Log { `log`: fn () -> return () } fn f (k: thunk fn {Log} () -> return ()): return () := return ()"); }, /a thunk type needs each capability named/u);
});

await test("an alias carries a function's type parameter into a cap type argument like the direct form", () => {
  const source = "cap Raise[E] { `raise`: fn (E) -> return i64 }\ntype K[A] = thunk fn {t: Raise[A]} () -> return i64\nfn f[T] {s: Raise[T]} (k: K[T]): return i64 := {force k} {t: s} ()";
  checked(source);
  checked("cap Raise[E] { `raise`: fn (E) -> return i64 }\ntype Box[A] = (A, A)\nfn f[T] {Raise[Box[T]]} (b: Box[T]): return i64 := perform Raise[Box[T]]`raise`(b)");
});

// An alias is transparent: P[T] does not use T, so P[u8] is i32 itself, and a cap at one is the cap at the other.
await test("Raise[P[u8]] is Raise[i32] when P[T] is i32", () => {
  const declarations = "cap Raise[E] { `raise`: fn (E) -> return i64 }\ntype P[T] = i32\nfn k {Raise[i32]} (n: i32): return i64 := perform Raise[i32]`raise`(n)\n";
  checked(`${declarations}fn main {Raise[P[u8]]} (n: P[u16]): return i64 := k(n)`);
  checked(`${declarations}fn main {Raise[P[u8]]} (n: i32): return i64 := perform Raise[P[u64]]\`raise\`(n)`);
});

const at = { line: 1, column: 1 };
const named = (written: string, args: readonly Type[] = []): Type => ({ kind: "name", loc: at, name: written, args });
const hTag = (args?: readonly Type[]): Type => ({ kind: "tag", loc: at, value: "m#H.H", ...(args === undefined ? {} : { args }) });
const hAliases: Aliases = new Map([["H", { parameters: [{ loc: at, name: "T" }], body: hTag([named("T")]) }]]);

// A struct's or enum's tag carries its type's arguments: H[u8] and H[i32] differ though no field holds T.
await test("a tag's arguments tell its type's instances apart", () => {
  const [small, wide] = [named("H", [named("u8")]), named("H", [named("i32")])];
  assert.ok(!sameType(hAliases, small, wide));
  assert.equal(assignable(hAliases, small, wide), false);
  assert.notEqual(capabilityId(hAliases, { loc: at, capability: "Layout", args: [small] }), capabilityId(hAliases, { loc: at, capability: "Layout", args: [wide] }));
});

// A tag without arguments, a value's, widens to the tag at any arguments, and an argument's locality is not part of the key.
await test("a bare tag widens to any of its type's instances, and a tag argument's locality is not keyed", () => {
  const small = named("H", [named("u8")]);
  assert.equal(assignable(hAliases, hTag(), small), true);
  assert.equal(assignable(hAliases, small, hTag()), false);
  const thunk = (captures: readonly Capture[]): Type => ({ kind: "thunk", loc: at, aborts: false, effects: [], captures, computation: { kind: "return", loc: at, value: named("i32") } });
  const [placed, plain] = [named("H", [thunk([{ kind: "variable", name: "Alloc", loc: at }])]), named("H", [thunk([])])];
  assert.ok(sameType(hAliases, placed, plain));
});

// Locality is tracked apart from types, so an effect's type argument's locality tells neither effects nor the function
// Types that require them apart, as it tells no cap instances apart.
await test("an effect argument's locality tells neither effects nor function types apart", () => {
  const thunk = (captures: readonly Capture[]): Type => ({ kind: "thunk", loc: at, aborts: false, effects: [], captures, computation: { kind: "return", loc: at, value: named("i32") } });
  const raise = (captures: readonly Capture[]): EffectReference => ({ kind: "capability", loc: at, capability: "Raise", args: [named("H", [thunk(captures)])] });
  const [placed, plain] = [raise([{ kind: "variable", name: "Alloc", loc: at }]), raise([])];
  assert.ok(sameEffects(hAliases, [placed], [plain]));
  const fn = (effect: EffectReference): Type => ({ kind: "function", loc: at, aborts: false, effects: [effect], parameters: [], result: { kind: "return", loc: at, value: named("i32") } });
  assert.ok(sameType(hAliases, fn(placed), fn(plain)));
});

await test("a type parameter written as an effect is still an unknown capability", () => {
  assert.throws(() => { checked("fn f [E] {E} (): return () := return ()"); }, /unknown capability 'E'/u);
});

await test("a cap type argument that is the function's type parameter reaches the handler of its instantiation, not the handler of the cap name", async () => {
  assert.deepEqual(await printed("generic-cap-argument"), ["boom"]);
});

await test("f[String] and f[i64] of one generic function each reach their own handler", async () => {
  assert.deepEqual(await printed("generic-cap-two-instantiations"), ["int handler", "from string"]);
});

// Check and run must agree: each program below used to check and then fail or hang in the emitter.
const rejected = async (fixture: string): Promise<void> => {
  const source = await readFile(new URL(`fixtures/rejected-generic-cap-${fixture}.ltir`, import.meta.url), "utf8");
  checked(source);
};

await test("a function expression's own type parameter cannot reach a cap type argument through a call", async () => {
  await assert.rejects(rejected("fnexpr-erased"), /7:55: capability 'Raise\[A\]' cannot take the type parameter 'A'/u);
});

// These three programs were rejected while a generic function was copied per instantiation; one evidence-passing function needs no copy, so they check.
await test("polymorphic recursion through a generic function with cap type arguments checks, with no copy to grow without end", async () => {
  checked(await readFile(new URL("fixtures/generic-cap-polyrec-unbounded.ltir", import.meta.url), "utf8"));
});

await test("polymorphic recursion that grows only around a two-function cycle checks and runs", async () => {
  assert.deepEqual(await printed("generic-cap-two-fn-expanding"), ["ok"]);
});

await test("a generic function with cap type arguments is usable as a value and reaches its handler", async () => {
  assert.deepEqual(await printed("generic-cap-global-as-value"), ["via value"]);
});

await test("a recursive call at a declared type name, an alias of one, or in a cycle that does not grow stays finite and runs", async () => {
  assert.deepEqual(await printed("generic-cap-alias-rec"), ["alias closed"]);
  assert.deepEqual(await printed("generic-cap-nominal-rec"), ["step"]);
  assert.deepEqual(await printed("generic-cap-nongrowing-cycle"), ["pair"]);
});

await test("h[E, F] {Raise[E], Raise[F]} called at two types reaches each handler", async () => {
  assert.deepEqual(await printed("generic-two-params"), ["string handler", "int handler"]);
});

// The ambiguity error belongs to the rule that matched handlers by their instantiated instance; static resolution by written instance has no ambiguity, so this waits for the user's decision on whether the error stays.
await test("PENDING DECISION (old overlap rule): h[E, F] {Raise[E], Raise[F]} called at one type for both is ambiguous", { skip: "static resolution by written instance accepts this call; the compile error returns only if the user decides it should" }, async () => {
  const source = await readFile(new URL("fixtures/generic-two-params.ltir", import.meta.url), "utf8");
  const same = source.replace("h[String, i64](`a`, `1`)", "h[String, String](`a`, `b`)");
  assert.notEqual(same, source);
  assert.throws(() => { checked(same); }, /Raise\[E\] and Raise\[F\] become the same instance Raise\[String\]; neither is more specific/u);
});

await test("a call inside a local Raise[E] handler reaches it when the callee's effect was written Raise[E], and the outer handler when it was written Raise[String]", async () => {
  assert.deepEqual(await printed("generic-handler-call-through"), ["outer String handler", "local E handler", "after"]);
});

await test("cap tag arguments containing a comma stay distinct instances", () => {
  const declarations = "cap P[A, B] { `get`: fn! () -> return A }\n";
  const handled = "with { {p: P[`x`, `y,tag:z`]} = handler[String] {\n    P[`x`, `y,tag:z`] { `get`: fn!(): return `x` := abort `handled by P[x, y,tag:z]` }\n  } } in\n    let v = use {q: p} () in\n    return v\n  in return result\n";
  const source = (instance: string, result: string): string => `${declarations}fn! use {q: P[${instance}]} (): return ${result} := perform q\`get\`()\nfn main (): return String :=\n  let result = ${handled}`;
  assert.throws(() => { checked(source("`x,tag:y`, `z`", "`x,tag:y`")); }, /capability 'p' has type P\[`x`, `y,tag:z`\], expected P\[`x,tag:y`, `z`\]/u);
  checked(source("`x`, `y,tag:z`", "`x`"));
});

await test("a handler with two blocks for the same cap instance is rejected", () => {
  const typed = "cap Raise[E] { `raise`: fn! (E) -> return i64 }\ntype S = String\nfn make (): handler[String] for Raise[String], Raise[i64] := handler[String] {\n    Raise[String] { `raise`: fn!(e: String): return i64 := abort e },\n    Raise[S] { `raise`: fn!(e: String): return i64 := abort e }\n  }\nfn main (): return String :=\n  let result = with { {r: Raise[i64]} = make() } in\n    let n = perform r`raise`(`5`) in\n    let _ = drop n in return `unreached`\n  in return result\n";
  assert.throws(() =>{  checked(typed); }, /duplicate capability 'Raise\[S\]'/u);
  const plain = "cap Exc { `raise`: fn! (String) -> return i64 }\ncap Log { `log`: fn (String) -> return i64 }\nfn make (): handler[String] for Exc, Log := handler[String] {\n    Exc { `raise`: fn!(e: String): return i64 := abort e },\n    Exc { `raise`: fn!(e: String): return i64 := abort e }\n  }\nfn main (): return String :=\n  let result = with { {l: Log} = make() } in\n    let n = perform l`log`(`5`) in\n    let _ = drop n in return `unreached`\n  in return result\n";
  assert.throws(() =>{  checked(plain); }, /duplicate capability 'Exc'/u);
});

await test("a handler type listing equal cap instances is rejected from its fixture", async () => {
  const source = await readFile(new URL("fixtures/rejected-handler-for-equal-instances.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /duplicate capability 'Raise\[S\]'/u);
});

await test("a handler type listing the same cap instance twice is rejected", () => {
  const source = "cap Raise[E] { `raise`: fn! (E) -> return i64 } type S = String fn make (): handler[String] for Raise[String], Raise[S] := handler[String] { Raise[String] { `raise`: fn!(e: String): return i64 := abort e }, Raise[i64] { `raise`: fn!(e: i64): return i64 := let _ = drop e in abort `int` } }";
  assert.throws(() =>{  checked(source); }, /duplicate capability 'Raise\[S\]'/u);
  checked(source.replace("Raise[S] :=", "Raise[i64] :="));
});

await test("static resolution: fixture generic-resolve-closure-outside reaches the handler its written instance names", async () => {
  assert.deepEqual(await printed("generic-resolve-closure-outside"), ["local E handler","after"]);
});

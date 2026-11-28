import { checked, run } from "./program.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// Runs a fixture on the JavaScript target with a console that records its prints.
const printed = async (fixture: string): Promise<readonly string[]> => {
  const output: string[] = [];
  const effects = (): unknown => ({ Console: { print: (_capabilities: unknown, value: string): void => { output.push(value); } } });
  await run(await readFile(new URL(`fixtures/${fixture}.ltir`, import.meta.url), "utf8"), effects);
  return output;
};

await test("performing Raise[String] with an Int argument is a type mismatch", () => {
  const source = "cap Raise[E] { `raise`: fn (E) -> return Int } fn main {Raise[String]} (n: Int): return Int := perform Raise[String]`raise`(n)";
  assert.throws(() =>{  checked(source); }, /type mismatch: expected String, found Int/u);
  checked(source.replace("{Raise[String]} (n: Int)", "{Raise[Int]} (n: Int)").replace("perform Raise[String]", "perform Raise[Int]"));
});

await test("a cap written with the wrong number of type arguments is rejected with the expected count", () => {
  const declarations = "cap Raise[E] { `raise`: fn (E) -> return Int } cap Log { `log`: fn (String) -> return () } ";
  assert.throws(() =>{  checked(`${declarations}fn f {Raise} (): return () := return ()`); }, /1:\d+: capability 'Raise' expects 1 type argument\(s\), found 0/u);
  assert.throws(() =>{  checked(`${declarations}fn f {Log[Int]} (): return () := return ()`); }, /1:\d+: capability 'Log' expects 0 type argument\(s\), found 1/u);
  checked(`${declarations}fn f {Raise[Int], Log} (): return () := return ()`);
});

await test("Raise[String] beside Raise[Int] makes them different effects", () => {
  const declarations = `cap Raise[E] { \`raise\`: fn (E) -> return Int }
fn k {Raise[String], Raise[Int]} (): return Int := perform Raise[Int]\`raise\`(\`1\`)
`;
  checked(`${declarations}fn main {Raise[String], Raise[Int]} (): return Int := k()`);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Raise[String]} (): return Int := k()`); },
    /capability 'Raise\[Int\]' required by call is not available/u,
  );
});

await test("the spec's Each[Item] cap takes a callback alias at its type argument", () => {
  const declarations = `type Cb[A] = fn {Log} (A) -> return ()
cap Log { \`log\`: fn (String) -> return () }
cap Each[Item] { \`each\`: fn {Log} (f: Cb[Item]) -> return () }
fn logs {Log} (s: String): return () := perform Log\`log\`(s)
fn counts {Log} (n: Int): return () := let _ = drop n in return ()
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
  assert.throws(() => { checked(source); }, /2:12: an effect set holds only caps and named capabilities; there are no effect row variables/u);
});

// Regression: an unnamed capability in a thunk type read as a callback that takes whatever the caller has; thunks take only named capability parameters.
await test("a thunk type needs each capability named", () => {
  assert.throws(() => { checked("cap Log { `log`: fn () -> return () } fn f (k: thunk fn {Log} () -> return ()): return () := return ()"); }, /a thunk type needs each capability named/u);
});

await test("an alias carries a function's type parameter into a cap type argument like the direct form", () => {
  const source = "cap Console { `print`: fn (String) -> return () }\ncap Raise[E] { `raise`: fn (E) -> return Int }\ntype K[A] = thunk fn {t: Raise[A]} () -> return Int\nfn f[T] {s: Raise[T]} (k: K[T]): return Int := {force k} {t: s} ()";
  checked(source);
  checked("cap Raise[E] { `raise`: fn (E) -> return Int }\ntype Box[A] = (A, A)\nfn f[T] {Raise[Box[T]]} (b: Box[T]): return Int := perform Raise[Box[T]]`raise`(b)");
});

await test("a type parameter written as an effect is still an unknown capability", () => {
  assert.throws(() => { checked("fn f [E] {E} (): return () := return ()"); }, /unknown capability 'E'/u);
});

await test("a cap type argument that is the function's type parameter reaches the handler of its instantiation, not the handler of the cap name", async () => {
  assert.deepEqual(await printed("generic-cap-argument"), ["boom"]);
});

await test("f[String] and f[Int] of one generic function each reach their own handler", async () => {
  assert.deepEqual(await printed("generic-cap-two-instantiations"), ["int handler", "from string"]);
});

// Check and run must agree: each program below used to check and then fail or hang in the emitter.
const rejected = async (fixture: string): Promise<void> => {
  const source = await readFile(new URL(`fixtures/rejected-generic-cap-${fixture}.ltir`, import.meta.url), "utf8");
  checked(source);
};

await test("a function expression's own type parameter cannot reach a cap type argument through a call", async () => {
  await assert.rejects(rejected("fnexpr-erased"), /8:55: capability 'Raise\[A\]' cannot take the type parameter 'A'/u);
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
  const same = source.replace("h[String, Int](`a`, `1`)", "h[String, String](`a`, `b`)");
  assert.notEqual(same, source);
  assert.throws(() => { checked(same); }, /Raise\[E\] and Raise\[F\] become the same instance Raise\[String\]; neither is more specific/u);
});

await test("a call inside a local Raise[E] handler reaches it when the callee's effect was written Raise[E], and the outer handler when it was written Raise[String]", async () => {
  assert.deepEqual(await printed("generic-handler-call-through"), ["outer String handler", "local E handler", "after"]);
});

await test("cap tag arguments containing a comma stay distinct instances", () => {
  const declarations = "cap Console { `print`: fn (String) -> return () }\ncap P[A, B] { `get`: fn! () -> return A }\n";
  const handled = "with { {p: P[`x`, `y,tag:z`]} = handler[String] {\n    P[`x`, `y,tag:z`] { `get`: fn(): return `x` := abort `handled by P[x, y,tag:z]` }\n  } } in\n    let v = use {q: p} () in\n    return v\n  in perform Console`print`(result)\n";
  const source = (instance: string, result: string): string => `${declarations}fn! use {q: P[${instance}]} (): return ${result} := perform q\`get\`()\nfn main {Console} (): return () :=\n  let result = ${handled}`;
  assert.throws(() => { checked(source("`x,tag:y`, `z`", "`x,tag:y`")); }, /capability 'p' has type P\[`x`, `y,tag:z`\], expected P\[`x,tag:y`, `z`\]/u);
  checked(source("`x`, `y,tag:z`", "`x`"));
});

await test("a handler with two blocks for the same cap instance is rejected", () => {
  const typed = "cap Console { `print`: fn (String) -> return () }\ncap Raise[E] { `raise`: fn! (E) -> return Int }\ntype S = String\nfn make (): handler[String] for Raise[String], Raise[Int] := handler[String] {\n    Raise[String] { `raise`: fn(e: String): return Int := abort e },\n    Raise[S] { `raise`: fn(e: String): return Int := abort e }\n  }\nfn main {Console} (): return () :=\n  let result = with { {r: Raise[Int]} = make() } in\n    let n = perform r`raise`(`5`) in\n    let _ = drop n in return `unreached`\n  in perform Console`print`(result)\n";
  assert.throws(() =>{  checked(typed); }, /duplicate capability 'Raise\[S\]'/u);
  const plain = "cap Console { `print`: fn (String) -> return () }\ncap Exc { `raise`: fn! (String) -> return Int }\ncap Log { `log`: fn (String) -> return Int }\nfn make (): handler[String] for Exc, Log := handler[String] {\n    Exc { `raise`: fn(e: String): return Int := abort e },\n    Exc { `raise`: fn(e: String): return Int := abort e }\n  }\nfn main {Console} (): return () :=\n  let result = with { {l: Log} = make() } in\n    let n = perform l`log`(`5`) in\n    let _ = drop n in return `unreached`\n  in perform Console`print`(result)\n";
  assert.throws(() =>{  checked(plain); }, /duplicate capability 'Exc'/u);
});

await test("a handler type listing equal cap instances is rejected from its fixture", async () => {
  const source = await readFile(new URL("fixtures/rejected-handler-for-equal-instances.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /duplicate capability 'Raise\[S\]'/u);
});

await test("a handler type listing the same cap instance twice is rejected", () => {
  const source = "cap Raise[E] { `raise`: fn! (E) -> return Int } type S = String fn make (): handler[String] for Raise[String], Raise[S] := handler[String] { Raise[String] { `raise`: fn(e: String): return Int := abort e }, Raise[Int] { `raise`: fn(e: Int): return Int := let _ = drop e in abort `int` } }";
  assert.throws(() =>{  checked(source); }, /duplicate capability 'Raise\[S\]'/u);
  checked(source.replace("Raise[S] :=", "Raise[Int] :="));
});

await test("static resolution: fixture generic-resolve-closure-outside reaches the handler its written instance names", async () => {
  assert.deepEqual(await printed("generic-resolve-closure-outside"), ["local E handler","after"]);
});

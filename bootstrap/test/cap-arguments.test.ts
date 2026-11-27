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
  const source = "cap Raise[E] { `raise`: (E) -> return Int } fn main {Raise[String]} (n: Int): return Int := perform Raise[String]`raise`(n)";
  assert.throws(() =>{  checked(source); }, /type mismatch: expected String, found Int/u);
  checked(source.replace("{Raise[String]} (n: Int)", "{Raise[Int]} (n: Int)").replace("perform Raise[String]", "perform Raise[Int]"));
});

await test("a cap written with the wrong number of type arguments is rejected with the expected count", () => {
  const declarations = "cap Raise[E] { `raise`: (E) -> return Int } cap Log { `log`: (String) -> return () } ";
  assert.throws(() =>{  checked(`${declarations}fn f {Raise} (): return () := return ()`); }, /1:\d+: capability 'Raise' expects 1 type argument\(s\), found 0/u);
  assert.throws(() =>{  checked(`${declarations}fn f {Log[Int]} (): return () := return ()`); }, /1:\d+: capability 'Log' expects 0 type argument\(s\), found 1/u);
  checked(`${declarations}fn f {Raise[Int], Log} (): return () := return ()`);
});

await test("..e beside Raise[String] takes Raise[Int] as a different effect", () => {
  const declarations = `cap Raise[E] { \`raise\`: (E) -> return Int }
fn k {Raise[String], ..e} (): return Int := perform Raise[Int]\`raise\`(\`1\`)
`;
  checked(`${declarations}fn main {Raise[String], Raise[Int]} (): return Int := k()`);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Raise[String]} (): return Int := k()`); },
    /capability 'Raise\[Int\]' required by call is not available/u,
  );
});

await test("the spec's Each[Item] cap takes a row-polymorphic callback alias at its type argument", () => {
  const declarations = `type Cb[A]{..e} = {..e} (A) -> return ()
cap Log { \`log\`: (String) -> return () }
cap Each[Item] { \`each\`: {..e} (f: thunk Cb[Item]{..e}) -> return () }
`;
  const each = "Each[String] { `each`: fn {..e} (f: thunk Cb[String]{..e}): return () := {force f}(`item`) }";
  checked(`${declarations}fn main {Log} (): return () := with handler[()] { ${each} } in perform Each[String]\`each\`(thunk fn {Log} (s: String): return () := perform Log\`log\`(s))`);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Log} (): return () := with handler[()] { ${each} } in perform Each[String]\`each\`(thunk fn {Log} (n: Int): return () := let _ = drop n in return ())`); },
    /type mismatch/u,
  );
});

await test("an alias carries a function's type parameter into a cap type argument like the direct form", () => {
  const source = "cap Console { `print`: (String) -> return () }\ncap Raise[E] { `raise`: (E) -> return Int }\ntype K[A] = thunk {Raise[A]} return Int\nfn f[T] {..r} (k: K[T]): return Int :=\n  with handler[Int] {\n    Raise[String] { `raise`: fn {Console} (e: String): return Int := let _ = perform Console`print`(`inner String handler in f`) in let _ = drop e in return `1` }\n  } in force k\nfn main {Console} (): return () :=\n  let result = with handler[String] {\n    Raise[String] { `raise`: fn(e: String): return Int := let _ = drop e in abort `outer handler (what the types say)` }\n  } in\n    let n = f[String](thunk perform Raise[String]`raise`(`x`)) in\n    let _ = drop n in\n    return `inner handled`\n  in perform Console`print`(result)\n";
  checked(source);
  checked("cap Raise[E] { `raise`: (E) -> return Int }\ntype Box[A] = (A, A)\nfn f[T] {Raise[Box[T]]} (b: Box[T]): return Int := perform Raise[Box[T]]`raise`(b)");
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

await test("{Raise[String], Raise[E]} at E := String is one instance, so a lone Raise[String] handler takes both performs", async () => {
  assert.deepEqual(await printed("generic-cap-specific-wins"), ["first", "int handler", "a", "b", "done"]);
});

// Check and run must agree: each program below used to check and then fail or hang in the emitter.
const rejected = async (fixture: string): Promise<void> => {
  const source = await readFile(new URL(`fixtures/rejected-generic-cap-${fixture}.ltir`, import.meta.url), "utf8");
  checked(source);
};

await test("a function expression's own type parameter cannot reach a cap type argument through a call", async () => {
  await assert.rejects(rejected("fnexpr-erased"), /capability 'Raise\[A\]' cannot take the type parameter 'A'/u);
});

await test("polymorphic recursion through a function copied per instantiation is rejected", async () => {
  await assert.rejects(rejected("polyrec"), /polymorphic recursion through 'q' cannot be copied per instantiation/u);
});

await test("polymorphic recursion that grows only around a two-function cycle is rejected, not just a self-call", async () => {
  await assert.rejects(rejected("two-fn-expanding"), /polymorphic recursion through 'f' cannot be copied per instantiation/u);
});

await test("a function copied per instantiation cannot be used as a value", async () => {
  await assert.rejects(rejected("global-as-value"), /generic function 'f' has capability type arguments that mention its type parameters, so it can only be called, not used as a value/u);
});

await test("a recursive call at a declared type name, an alias of one, or in a cycle that does not grow stays finite and runs", async () => {
  assert.deepEqual(await printed("generic-cap-alias-rec"), ["alias closed"]);
  assert.deepEqual(await printed("generic-cap-nominal-rec"), ["step"]);
  assert.deepEqual(await printed("generic-cap-nongrowing-cycle"), ["pair"]);
});

await test("cap tag arguments containing a comma stay distinct instances", () => {
  const source = "cap Console { `print`: (String) -> return () }\ncap P[A, B] { `get`: () -> return A }\nfn main {Console} (): return () :=\n  let result = with handler[String] {\n    P[`x`, `y,tag:z`] { `get`: fn(): return `x` := abort `handled by P[x, y,tag:z]` }\n  } in\n    let v = perform P[`x,tag:y`, `z`]`get`() in\n    return v\n  in perform Console`print`(result)\n";
  assert.throws(() =>{  checked(source); }, /capability 'P\[`x,tag:y`, `z`\]' is not available/u);
  checked(source.replace("perform P[`x,tag:y`, `z`]", "perform P[`x`, `y,tag:z`]"));
});

await test("a handler with two blocks for the same cap instance is rejected", () => {
  const typed = "cap Console { `print`: (String) -> return () }\ncap Raise[E] { `raise`: (E) -> return Int }\ntype S = String\nfn make (): handler[String] for Raise[String], Raise[Int] := handler[String] {\n    Raise[String] { `raise`: fn(e: String): return Int := abort e },\n    Raise[S] { `raise`: fn(e: String): return Int := abort e }\n  }\nfn main {Console} (): return () :=\n  let result = with {r: Raise[Int]} = make() in\n    let n = perform r`raise`(`5`) in\n    let _ = drop n in return `unreached`\n  in perform Console`print`(result)\n";
  assert.throws(() =>{  checked(typed); }, /duplicate capability 'Raise\[S\]'/u);
  const plain = "cap Console { `print`: (String) -> return () }\ncap Exc { `raise`: (String) -> return Int }\ncap Log { `log`: (String) -> return Int }\nfn make (): handler[String] for Exc, Log := handler[String] {\n    Exc { `raise`: fn(e: String): return Int := abort e },\n    Exc { `raise`: fn(e: String): return Int := abort e }\n  }\nfn main {Console} (): return () :=\n  let result = with {l: Log} = make() in\n    let n = perform l`log`(`5`) in\n    let _ = drop n in return `unreached`\n  in perform Console`print`(result)\n";
  assert.throws(() =>{  checked(plain); }, /duplicate capability 'Exc'/u);
});

await test("a handler type listing the same cap instance twice is rejected", () => {
  const source = "cap Raise[E] { `raise`: (E) -> return Int } type S = String fn make (): handler[String] for Raise[String], Raise[S] := handler[String] { Raise[String] { `raise`: fn(e: String): return Int := abort e }, Raise[Int] { `raise`: fn(e: Int): return Int := let _ = drop e in abort `int` } }";
  assert.throws(() =>{  checked(source); }, /duplicate capability 'Raise\[S\]'/u);
  checked(source.replace("Raise[S] :=", "Raise[Int] :="));
});

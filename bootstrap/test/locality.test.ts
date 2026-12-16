import { allocDeclarations, checked } from "./program.ts";
import assert from "node:assert/strict";
import { checkLmir } from "#src/typing/program.ts";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const escaped = /local to the scope/u;
const cap = `cap A { \`go\`: fn () -> return String } ${allocDeclarations}`;
const handlerOk = "handler[thunk return String] { A { `go`: fn(): return String := return `ok` } }";

// Regression: a thunk made from a held thunk kept only its @ scopes, so a thunk that captured a with's cap left the with by being wrapped in a second thunk.
await test("a thunk that holds a thunk inherits its captures", () => {
  const source = `${cap}fn main {Alloc} (): return thunk return String := with { {a: A} = ${handlerOk} } in let t = return thunk perform a\`go\`() in return thunk force t`;
  assert.throws(() => { checked(source); }, escaped);
});

// Regression: a clause wrapped an aborting thunk in a tuple, and a second thunk unpacked and forced it after the clause returned.
await test("a thunk that holds a tuple of local thunks inherits their scopes", () => {
  const source = `cap A { \`a\`: fn! () -> return thunk! return () } ${allocDeclarations}fn main {Alloc} (): return () := with { {c5: A} = handler[()] { A { \`a\`: fn!(): return thunk! return () := let f = return thunk { abort () } in let p = return (f, ()) in return thunk p match { case (g, u) => let _ = return u in force g } } } } in let _ = perform c5\`a\`() in return ()`;
  // The operation's result type cannot name the Alloc the second thunk captures, so the escape shows as the @1 scope it inherited.
  assert.throws(() => { checked(source); }, /found return thunk! return ! at \{@1, Alloc\}/u);
});

// Regression: a local fn or handler returned from a call held the call's computation parameter without carrying its scope, so the parameter was invoked after the call returned.
await test("a returned local fn or handler cannot hold a computation parameter of the call", () => {
  checked(`${allocDeclarations}fn call {Alloc} (f: fn () -> return String): return String := let g = return thunk fn(): return String := f() in {force g}()`);
  assert.throws(() => { checked("fn escape(f: fn () -> return String): fn () -> return String := fn(): return String := f()"); }, escaped);
  assert.throws(() => { checked(`${allocDeclarations}fn escape {Alloc} (f: fn () -> return String): fn () -> return String := let t = return thunk f() in fn(): return String := force t`); }, escaped);
  assert.throws(() => { checked(`${cap}fn escape {Alloc} (f: fn () -> return String): handler[String] for A at {Alloc} := handler[String] { A { \`go\`: fn(): return String := f() } }`); }, escaped);
});

// Regression: a call left the callee's formal capability name in the result's captures, so a forwarding function was rejected and an inner capability could pass as an outer one of the formal's name.
await test("a call result is captured by the actual capability arguments, not the callee's formal names", () => {
  const mk = `${cap}fn mk {p: A, Alloc} (): return thunk return String at {p, Alloc} := return thunk perform p\`go\`() `;
  checked(`${mk}fn forward {q: A, Alloc} (): return thunk return String at {q, Alloc} := mk {p: q} ()`);
  const inner = "handler[thunk return String at {p, Alloc}] { A { `go`: fn(): return String := return `inner` } }";
  assert.throws(() => { checked(`${mk}fn main {p: A, Alloc} (): return thunk return String at {p, Alloc} := with { {q: A} = ${inner} } in mk {p: q} ()`); }, /at \{q, Alloc\}|local to/u);
});

const load = async (fixture: string): Promise<string> => {
  const source = await readFile(new URL(`fixtures/rejected-locality-${fixture}.ltir`, import.meta.url), "utf8");
  return source;
};

// Regression: capturesOf skipped union and mu, so a local thunk traveled out of its with inside a union or a recursive type.
await test("a local thunk cannot leave its with inside a union or mu type", async () => {
  const sources = [await load("union"), await load("union-abort")];
  for (const source of sources) {assert.throws(() => { checked(source); }, escaped);}
  // The handler's own result type names the cap it binds, which is not in scope at the handler expression (ltir.typ :300).
  const mu = await load("mu");
  assert.throws(() => { checked(mu); }, /'a' in capture set is neither a value nor a capability variable in scope/u);
});

// A cell captures the Alloc it is built from: one from the entry's Alloc leaves the function that built it, one from an
// Alloc a with installs stays in that with.
await test("a cell built from an Alloc a with installs cannot be the result of that with", async () => {
  const accepted = await readFile(new URL("fixtures/alloc-arena.ltir", import.meta.url), "utf8");
  checked(accepted);
  const escaping = await load("arena");
  assert.throws(() => { checked(escaping); }, /return List at \{arena[^}]*\} is local to the scope @1 of capability 'arena' and cannot be the result of the with that binds it/u);
});

// A call puts each parameter a capture set names at what its argument holds, in both dialects.
await Promise.all(["ltir", "lmir"].map(async (dialect) => {
  const checkSource = (source: string): void => { if (dialect === "lmir") {checkLmir(parse(source));} else {checked(source);} };
  await Promise.all(([
    ["argument captures keep caller names that collide with callee capabilities", "capture-call-capability-collision"],
    ["parameters naming each other agree regardless of set order", "capture-call-sets"],
    ["a parameter names what an aggregate argument holds", "capture-call-inference"],
    ["explicit type arguments leave parameter captures to the arguments", "capture-call-type-argument"],
    ["function type parameters values and bundle entries name their arguments", "capture-call-paths"],
    ["a parameter names the thunks nested in its argument", "capture-call-nested"],
    ["an argument that holds nothing makes its parameter name nothing", "capture-call-empty"],
    ["a result naming two parameters holds the union of their arguments", "capture-call-union"],
    ["thunk captures widen to a containing set", "capture-thunk-inclusion"],
    ["aggregate value captures widen to a containing set", "capture-value-inclusion"],
    ["parameter names work in function types and fn declarations", "capture-parameters"],
    ["capture sets survive tuples unions mu and alias expansion", "capture-value-types"],
    ["a result names what a parameter holds", "capture-function-parameter"],
    ["value capture equality ignores set order", "capture-set-equality"],
    ["value capture sets accept in-scope capability variables", "capture-capability-scope"],
  ] satisfies readonly (readonly [string, string])[]).map(async ([name, fixture]: readonly [string, string]) => {
    await test(`${dialect}: ${name}`, async () => {
      const source = await readFile(new URL(`fixtures/${fixture}.${dialect}`, import.meta.url), "utf8");
      checkSource(source);
      checkSource(print(parse(source)));
    });
  }));
  await Promise.all(([
    ["colliding capability names cannot change inferred result captures", "rejected-capture-call-capability-collision", /type mismatch/u],
    ["an argument that holds nothing stays exact", "rejected-capture-call-empty-mismatch", /type mismatch/u],
    ["thunk captures cannot narrow to a smaller set", "rejected-capture-thunk-narrowing", /type mismatch/u],
    ["a call's result captures must match their use", "rejected-capture-call-result-mismatch", /type mismatch/u],
    ["parameter names cannot be used as types", "rejected-capture-as-type", /unknown type 'v'/u],
    ["type parameters cannot be used in capture sets", "rejected-type-as-capture", /type variable 't' cannot appear in a capture set/u],
    ["thunkless value types reject capture sets", "rejected-capture-thunkless-value", /value type requires it to hold a thunk/u],
    ["function parameters reject capability captures", "rejected-capability-in-parameter-captures", /function parameter capture set may name only earlier parameters; found 'a'/u],
    ["different value capture sets are not assignable", "rejected-capture-set-mismatch", /return Pair at \{@1\} is local to the scope @1 and cannot be returned or stored out of it; expected return Pair at \{@2\}/u],
    ["value capture names must be in scope", "rejected-capture-value-out-of-scope", /'a' in capture set is neither a value nor a capability variable in scope/u],
    ["a value cannot take the name of a capability variable in scope", "rejected-name-value-shadows-capability", /value 's' has the name of a capability variable in scope/u],
    ["a capability variable cannot take the name of a value in scope", "rejected-name-capability-shadows-value", /capability variable 'c1' has the name of a value in scope/u],
  ] satisfies readonly (readonly [string, string, Readonly<RegExp>])[]).map(async ([name, fixture, message]: readonly [string, string, Readonly<RegExp>]) => {
    await test(`${dialect}: ${name}`, async () => {
      const source = await readFile(new URL(`fixtures/${fixture}.${dialect}`, import.meta.url), "utf8");
      assert.throws(() => {checkSource(source);}, message);
    });
  }));
}));

// Regression: a function whose parameter accepts only `at {c}` cannot stand where one whose parameter accepts `at {c, d}` is expected. A change that compared parameter capture sets covariantly would accept it and let a {c, d} thunk reach a body that assumed only {c}.
await test("ltir: a function parameter cannot narrow its capture set", async () => {
  const source = await readFile(new URL("fixtures/rejected-capture-parameter-narrowing.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /type mismatch/u);
});

// Regression: a function whose parameter accepts `at {c, d}` takes every thunk a parameter `at {c}` would, so it stands where that function is expected (ltir.typ: parameter capture sets assign in the reverse direction). Comparing parameters invariantly rejected it.
await test("ltir: a function parameter may widen its capture set", async () => {
  const source = await readFile(new URL("fixtures/capture-parameter-widening.ltir", import.meta.url), "utf8");
  checked(source);
});

// Regression: a thunk parameter with no capture set takes a thunk of any locality for one call, so a function whose parameter is `at {c}` must not stand for it. Treating the empty set as the narrowest let a thunk local to an inner `with` escape at `{c}` and abort to a dead boundary (C: stack-use-after-scope).
await test("ltir: a captured thunk parameter cannot stand for an uncaptured one", async () => {
  const source = await readFile(new URL("fixtures/rejected-capture-parameter-uncaptured-widening.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /type mismatch/u);
});

// A clause takes its arguments at any locality and holds them in its own call scope: it may hand one back, which the
// Perform places at the join of what the handler holds and the arguments' localities, and may not abort with it. A
// Capability parameter `p` names no handler, so a perform through it is also local to `p`.
await test("a clause hands back its argument only at the argument's locality", () => {
  const list = "type List = mu X. (`nil`) | (`cons`, String, X)\n";
  const pick = (arrow: string): string => `${list}cap Pick { \`pick\`: ${arrow} (List) -> return List }\n${allocDeclarations}`;
  const arena = "{arena: Alloc, owner: Owner} = handler[List] { Alloc { `allocate`: fn (size: usize, align: usize): return _L4core6Option[Block] := perform Alloc`allocate`(size, align), `resize`: fn (block: Block, align: usize, size: usize): return _L4core4Bool := perform Alloc`resize`(block, align, size), `remap`: fn (block: Block, align: usize, size: usize): return _L4core6Option[Block] := perform Alloc`remap`(block, align, size) }, Owner { `free`: fn (block: Block, align: usize): return () := perform Owner`free`(block, align) } }";
  const inArena = (arrow: string, clause: string): string => `${pick(arrow)}fn build {Alloc} (head: String): return List at {Alloc} := return { roll (\`cons\`, head, { roll (\`nil\`) : List }) : List }
fn main {Alloc, Owner} (): return List := with { {p: Pick} = handler[List] { Pick { \`pick\`: ${arrow} (l: List): return List := ${clause} } } } in with { ${arena} } in let inner = build {Alloc: arena} (\`arena\`) in perform p\`pick\`(inner)`;
  checked(`${pick("fn")}fn choose {p: Pick} (l: List): return List at {p, l} := perform p\`pick\`(l)\n`);
  assert.throws(() => { checked(`${pick("fn")}fn choose {p: Pick} (l: List): return List at {l} := perform p\`pick\`(l)\n`); }, /type mismatch: expected return List at \{@1\}/u);
  assert.throws(() => { checked(inArena("fn", "return l")); }, /at \{arena[^}]*\} is local to the scope @1 of capability 'arena'/u);
  assert.throws(() => { checked(inArena("fn!", "abort l")); }, /at \{@2\} is local to the scope @2 and cannot be returned or stored out of it; expected List/u);
});

// A cap's identity ignores the locality of its type arguments, so a handler fills a requirement only when its type
// Arguments are no more local: one for Get[thunk at {a}] handed to {Get[thunk]} would return a thunk of a's scope as global.
await test("a capability fills a requirement only at type arguments no more local than the requirement's", () => {
  const source = `cap A { \`go\`: fn () -> return String }\ncap Get[T] { \`get\`: fn () -> return T }\n${allocDeclarations}fn leak {Get[thunk return String]} (): return thunk return String := perform Get[thunk return String]\`get\`()
fn main {Alloc} (): return thunk return String := with { {a: A} = ${handlerOk} } in let t = return thunk perform a\`go\`() in with { {g: Get[thunk return String at {a, Alloc}]} = handler[thunk return String] { Get[thunk return String at {a, Alloc}] { \`get\`: fn(): return thunk return String at {a, Alloc} := return t } } } in leak {Get[thunk return String]: g} ()`;
  assert.throws(() => { checked(source); }, /capability 'g' has type Get\[thunk return String at \{a, Alloc\}\], expected Get\[thunk return String\]/u);
});

// A clause may return a cell it builds from the Alloc its handler requires. A perform through the with's variable, and a
// Call handed that variable, resume at that Alloc, so a function returning the result must declare it.
await test("a cell a clause builds is local to the Alloc its handler requires", () => {
  const list = `type List = mu X. (\`nil\`) | (\`cons\`, String, X)\ncap Grow { \`grow\`: fn (List) -> return List }\n${allocDeclarations}fn cons {Alloc} (l: List): return List at {l, Alloc} := return { roll (\`cons\`, \`x\`, l) : List at {l, Alloc} }
fn callee {Grow} (l: List): return List at {l} := perform Grow\`grow\`(l)\n`;
  const grow = "handler[List at {Alloc}] { Grow { `grow`: fn {Alloc} (l: List): return List := cons(l) } }";
  const inner = (result: string, call: string): string => `${list}fn inner {Alloc} (): return ${result} := with { {g: Grow} = ${grow} } in ${call}\n`;
  for (const call of ["perform g`grow`({ roll (`nil`) : List })", "callee {Grow: g} ({ roll (`nil`) : List })"]) {
    checked(inner("List at {Alloc}", call));
    assert.throws(() => { checked(inner("List", call)); }, /type mismatch: expected return List, found return List at \{Alloc\}/u);
  }
});

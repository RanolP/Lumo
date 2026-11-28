import assert from "node:assert/strict";
import { checked } from "./program.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const escaped = /local to the scope/u;
const cap = "cap A { `go`: fn () -> return String } ";
const handlerOk = "handler[thunk return String] { A { `go`: fn(): return String := return `ok` } }";

// Regression: a thunk made from a held thunk kept only its @ scopes, so a thunk that captured a with's cap left the with by being wrapped in a second thunk.
await test("a thunk that holds a thunk inherits its captures", () => {
  const source = `${cap}fn main (): return thunk return String := with { {a: A} = ${handlerOk} } in let t = return thunk perform a\`go\`() in return thunk force t`;
  assert.throws(() => { checked(source); }, escaped);
});

// Regression: a clause wrapped an aborting thunk in a tuple, and a second thunk unpacked and forced it after the clause returned.
await test("a thunk that holds a tuple of local thunks inherits their scopes", () => {
  const source = "cap A { `a`: fn! () -> return thunk! return () } fn main (): return () := with { {c5: A} = handler[()] { A { `a`: fn(): return thunk! return () := let f = return thunk { abort () } in let p = return (f, ()) in return thunk p match { case (g, u) => let _ = return u in force g } } } } in let _ = perform c5`a`() in return ()";
  assert.throws(() => { checked(source); }, escaped);
});

// Regression: a local fn or handler returned from a call held the call's computation parameter without carrying its scope, so the parameter was invoked after the call returned.
await test("a returned local fn or handler cannot hold a computation parameter of the call", () => {
  checked("fn call(f: fn () -> return String): return String := let g = return thunk fn(): return String := f() in {force g}()");
  assert.throws(() => { checked("fn escape(f: fn () -> return String): fn () -> return String := fn(): return String := f()"); }, escaped);
  assert.throws(() => { checked("fn escape(f: fn () -> return String): fn () -> return String := let t = return thunk f() in fn(): return String := force t"); }, escaped);
  assert.throws(() => { checked(`${cap}fn escape(f: fn () -> return String): handler[String] for A := handler[String] { A { \`go\`: fn(): return String := f() } }`); }, escaped);
});

// Regression: a call left the callee's formal capability name in the result's captures, so a forwarding function was rejected and an inner capability could pass as an outer one of the formal's name.
await test("a call result is captured by the actual capability arguments, not the callee's formal names", () => {
  const mk = `${cap}fn mk {p: A} (): return thunk return String at {p} := return thunk perform p\`go\`() `;
  checked(`${mk}fn forward {q: A} (): return thunk return String at {q} := mk {p: q} ()`);
  const inner = "handler[thunk return String at {p}] { A { `go`: fn(): return String := return `inner` } }";
  assert.throws(() => { checked(`${mk}fn main {p: A} (): return thunk return String at {p} := with { {q: A} = ${inner} } in mk {p: q} ()`); }, /at \{q\}|local to/u);
});

const load = async (fixture: string): Promise<string> => {
  const source = await readFile(new URL(`fixtures/rejected-locality-${fixture}.ltir`, import.meta.url), "utf8");
  return source;
};

// Regression: capturesOf skipped union and mu, so a local thunk traveled out of its with inside a union or a recursive type.
await test("a local thunk cannot leave its with inside a union or mu type", async () => {
  const sources = [await load("union"), await load("union-abort"), await load("mu")];
  for (const source of sources) {assert.throws(() => { checked(source); }, escaped);}
});

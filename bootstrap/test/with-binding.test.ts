import { checked, run } from "./program.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const rejected: readonly (readonly [string, RegExp])[] = [
  ["rejected-with-bind-handler", /'h' cannot bind a handler; a handler is bound only by destructuring/u],
  ["rejected-with-partial-destructuring", /the handler implements 'Log', which the destructuring does not name/u],
  ["rejected-with-missing-slot", /capability 'Log' is not available/u],
  ["rejected-with-extra-slot", /capability 'Log' is bound more than once/u],
  ["rejected-with-cap-name-binding", /'Log' is a capability name; bind the capability to a variable name/u],
  // Regression: `{Console: Log} = ...` shadowed the name `Console`, which an unnamed `{Console}` requirement resolves to, so it reached the wrong handler.
  ["rejected-with-other-cap-name-binding", /'Console' is a capability name; bind the capability to a variable name/u],
  // Regression: `mk {Log: l} ()` renamed only named capability arguments in the result type, so a thunk capturing `{Log}` escaped its `with` as `{Log}` instead of being local to `{l}`.
  ["rejected-handed-cap-result-captures", /local to the scope .* of capability 'l'/u],
];

// Regression: a with block bound a handler by name or by a partial or repeated destructuring, so the handler's capabilities were not all linearly bound at the block.
await test("a with block binds a handler only by destructuring that names each of its capabilities once", async () => {
  const sources = await Promise.all(rejected.map(async ([name]: readonly [string, unknown]) => { const source = await readFile(new URL(`fixtures/${name}.ltir`, import.meta.url), "utf8"); return source; }));
  for (const [index, [name, message]] of rejected.entries()) {
    assert.throws(() => { checked(sources[index] ?? ""); }, message, name);
  }
});

// Regression: a with-bound cap was also found by its cap name, so `perform Log` inside the with reached the handler it bound instead of an enclosing `Log` requirement.
await test("a with-bound cap is reached only by its binding name", () => {
  const declarations = "cap Log { `log`: fn () -> return () }\n";
  const bound = "with { {c1: Log} = handler[()] { Log { `log`: fn(): return () := return () } } } in ";
  assert.throws(() => { checked(`${declarations}fn main (): return () := ${bound}perform Log\`log\`()`); }, /capability 'Log' is not available/u);
  checked(`${declarations}fn main {Log} (): return () := ${bound}perform c1\`log\`()`);
});

// Regression: a clause's named requirement had no slot at its with, so the clause crashed at run time reading an undefined bundle.
await test("a clause's named requirement is filled from the name in scope at the with", () => {
  const declarations = "cap Log { `log`: fn () -> return () }\ncap Ask { `ask`: fn () -> return () }\n";
  const ask = "Ask { `ask`: fn {l: Log} (): return () := perform l`log`() }";
  assert.throws(() => { checked(`${declarations}fn main (): return () := with { {a: Ask} = handler[()] { ${ask} } } in perform a\`ask\`()`); }, /capability 'l' required by the handler is not available/u);
});

// Regression: a handler value's bundle is in its producer's cap order, but a destructuring located its caps by the order of its own handler type, so `relay(): handler[String] for B, A := original()` handed `a` the bundle of B.
await test("a handler's caps are found by cap instance, not by the order its type lists them", async () => {
  const declarations = "cap A { `go`: fn () -> return String }\ncap B { `go`: fn () -> return String }\n";
  const original = "fn original (): handler[String] for A, B := handler[String] { A { `go`: fn(): return String := return `from A` }, B { `go`: fn(): return String := return `from B` } }\n";
  const relay = "fn relay (): handler[String] for B, A := original()\n";
  assert.equal(await run(`${declarations}${original}${relay}fn main (): return String := with { {a: A, b: B} = relay() } in perform a\`go\`()`), "from A");
});

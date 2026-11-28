import { checked, run } from "./program.ts";
import type { Capabilities } from "./program.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const silentConsole = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, _value: string): [] => [] } });
const loggedCapabilities = (): Capabilities => ({ Log: { log: (_capabilities: () => Capabilities): string => "logged" } });
const constantConsole = (): Capabilities => ({ Console: { get: (_capabilities: () => Capabilities): string => "console" } });

await test("an inner with wins when handlers provide the same tag", async () => {
  const source = "cap Pick { `pick`: () -> return String } fn main (): return String := with { {c1: Pick} = handler[String] { Pick { `pick`: fn(): return String := return `outer` } } } in with { {c2: Pick} = handler[String] { Pick { `pick`: fn(): return String := return `inner` } } } in perform c2`pick`()";
  assert.equal(await run(source), "inner");
});

await test("effects required by perform and calls must be available", () => {
  assert.throws(() =>{  checked("cap Console { `print`: (String) -> return () } fn main (): return () := perform Console`print`(`x`)"); }, /capability 'Console' is not available/u);
  const source = "cap Console { `print`: (String) -> return () } fn print {Console} (): return () := perform Console`print`(`x`)\nfn main (): return () := print()";
  assert.throws(() =>{  checked(source); }, /capability 'Console' required by call is not available/u);
});

await test("forcing a thunk of a function with capability parameters requires them at the force", () => {
  const source = "cap Fail { `fail`: (String) -> return String } fn use(t: thunk {l: Fail} (s: String) -> return String): return String := {force t}(`x`)";
  assert.throws(() =>{  checked(source); }, /named capability argument/u);
});

await test("an explicit empty thunk effect set rejects effectful bodies", () => {
  const source = "cap Fail { `fail`: (String) -> return String } fn main {Fail} (): return () := let _ = return { thunk { perform Fail`fail`(`no`) } : thunk {} return String } in return ()";
  // The body performs the shorthand variable Fail, so the thunk captures it; the written capture-free type no longer fits.
  assert.throws(() =>{  checked(source); }, /expected thunk return String, found thunk return String at \{Fail\}/u);
});

await test("__proto__ is an ordinary effect tag", async () => {
  const source = "cap Proto { `__proto__`: (String) -> return String } fn main (): return String := with { {c3: Proto} = handler[String] { Proto { `__proto__`: fn(v: String): return String := return v } } } in perform c3`__proto__`(`x`)";
  assert.equal(await run(source), "x");
});

// Regression: a thunk took its handler where it was forced, so a thunk made outside an inner with reached the inner handler.
await test("a thunk created outside with uses the handler it captured at creation", async () => {
  const source = "cap Pick { `pick`: () -> return String } fn main (): return String := with { {p: Pick} = handler[String] { Pick { `pick`: fn(): return String := return `outer` } } } in let t = return thunk { perform p`pick`() } in with { {c4: Pick} = handler[String] { Pick { `pick`: fn(): return String := return `inner` } } } in force t";
  assert.equal(await run(source), "outer");
});

// Regression: a thunk parameter was callable as f(x) because it shares a computation parameter's call-scope capture; only {force t} may use a thunk.
await test("a thunk parameter is used only through force, a computation parameter is called directly", async () => {
  const source = await readFile(new URL("fixtures/rejected-thunk-param-call.ltir", import.meta.url), "utf8");
  assert.throws(() => { checked(source); }, /1:48: only a global function name or a computation parameter is called directly/u);
});

// Regression: a callee could return a thunk it received, so the thunk outlived the capabilities its caller captured in it.
await test("a callee may force a received thunk or computation but cannot return or store it", () => {
  const declarations = "cap Log { `log`: () -> return () } ";
  checked(`${declarations}fn use(t: thunk () -> return ()): return () := {force t}()`);
  const escape = /imprisoned in the scope @1 and cannot be returned or stored out of it/u;
  assert.throws(() => { checked(`${declarations}fn leak(t: thunk () -> return ()): return thunk () -> return () := return t`); }, escape);
  assert.throws(() => { checked(`${declarations}fn leak(f: () -> return ()): return thunk () -> return () := return f`); }, escape);
  assert.throws(() => { checked(`${declarations}fn leak(f: () -> return ()): return (thunk () -> return (), ()) := return (f, ())`); }, escape);
  assert.throws(() => { checked(`${declarations}fn leak(f: () -> return ()): return thunk return () := return thunk f()`); }, escape);
});

const clauseWith = (result: string, body: string): string => `cap A { \`a\`: {Abort} () -> return ${result} } fn main (): return () := with { {c5: A} = handler[()] { A { \`a\`: fn(): return ${result} := ${body} } } } in let _ = perform c5\`a\`() in return ()`;

// Regression: a thunk that captured a capability variable of a with was returned out of it, where the handler is gone.
await test("a thunk that captured a with's capability cannot be the result of that with", () => {
  const source = "cap Log { `log`: () -> return () } fn main (): return thunk return () := with { {c: Log} = handler[thunk return ()] { Log { `log`: fn(): return () := return () } } } in return thunk perform c`log`()";
  assert.throws(() => { checked(source); }, /is imprisoned in the scope @1 of capability 'c' and cannot be the result of the with that binds it/u);
});

// Regression: a thunk or local fn that aborts is jailed in its handler clause, so it may be forced there but not leave it (Lean clause_force_abort_ok, clause_thunk_abort_rejected).
await test("a thunk or local function inside a clause may abort but cannot leave the clause", () => {
  const escape = /is imprisoned in the scope @1 and cannot be returned or stored out of it/u;
  checked(clauseWith("()", "force thunk { abort () }"));
  checked(clauseWith("()", "let f = return thunk fn(): return () := abort () in {force f}()"));
  assert.throws(() => { checked(clauseWith("thunk return ()", "return thunk { abort () }")); }, escape);
  assert.throws(() => { checked(clauseWith("thunk () -> return ()", "return thunk fn(): return () := abort ()")); }, escape);
  assert.throws(() => { checked(clauseWith("(thunk () -> return (), ())", "let f = return thunk fn(): return () := abort () in return (f, ())")); }, escape);
});

await test("abort outside a handler clause is rejected", () => {
  assert.throws(() =>{  checked("fn main (): return () := abort ()"); }, /abort is only allowed directly in a handler clause/u);
});

await test("every handler of one with block shares the block's result type", () => {
  const source = "cap A { `a`: () -> return String } cap B { `b`: () -> return String } fn main (): return String := with { {x: A} = handler[String] { A { `a`: fn(): return String := return `a` } }, {y: B} = handler[()] { B { `b`: fn(): return String := return `b` } } } in perform x`a`()";
  assert.throws(() => { checked(source); }, /handlers of one with block must share a result type/u);
});

await test("with requires its body to return the handler result type", () => {
  assert.throws(() =>{  checked("fn main (): return String := with { {} = handler[String] {} } in return ()"); }, /expected return String, found return \(\)/u);
});

await test("traceableError captured log", async () => {
  const output: string[] = [];
  const effects = (): Capabilities => ({ Sink: { write: (_capabilities: () => Capabilities, value: string): [] => { output.push(value); return []; } } });
  const source = `cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: {Abort} (String) -> return String }
cap Sink { \`write\`: (String) -> return () }
fn traceableError {log: Log} (): handler[String] {Sink} for Exc at {log} := handler[String] { Exc { \`raise\`: fn {Sink} (error: String): return String := let copy = dup error in let _ = perform log\`log\`(copy) in abort error } }
fn main {Sink} (): return String := with { {log: Log} = handler[String] { Log { \`log\`: fn {Sink} (message: String): return () := let _ = perform Sink\`write\`(message) in return () } } } in with { {c7: Log} = handler[String] { Log { \`log\`: fn {Sink} (message: String): return () := let _ = drop message in perform Sink\`write\`(\`B:\`) } } } in with { {exc: Exc} = traceableError {log: log} () } in perform exc\`raise\`(\`boom\`)`;
  assert.equal(await run(source, effects), "boom");
  assert.deepEqual(output, ["boom"]);
});

await test("a handler clause performs its required cap at the with site", async () => {
  const source = `cap Console { \`get\`: () -> return String }
cap Log { \`log\`: () -> return String }
fn f {l: Log} (): return String := perform l\`log\`()
fn main (): return String := with { {c8: Console} = handler[String] { Console { \`get\`: fn(): return String := return \`A\` } } } in let h = return thunk handler[String] { Log { \`log\`: fn {c8: Console} (): return String := perform c8\`get\`() } } in with { {c14: Log} = force h } in with { {c9: Console} = handler[String] { Console { \`get\`: fn(): return String := return \`B\` } } } in f {l: c14} ()`;
  assert.equal(await run(source), "A");
});

await test("cap operations may declare effects supplied by the performer", () => {
  const declaration = "cap Console { `get`: () -> return String } cap Ask { `ask`: {Console} () -> return String } ";
  checked(`${declaration}fn main {Ask, Console} (): return String := perform Ask\`ask\`() `);
  assert.throws(() =>{  checked(`${declaration}fn main {Ask} (): return String := perform Ask\`ask\`() `); }, /capability 'Console' required by call is not available/u);
});

await test("op effect wins over handler requirement inside a clause", async () => {
  const source = `cap Console { \`get\`: () -> return String }
cap Ask { \`ask\`: {Console} () -> return String }
fn main {Console} (): return String := with { {c10: Console} = handler[String] { Console { \`get\`: fn(): return String := return \`A\` } } } in let h = return thunk handler[String] { Ask { \`ask\`: fn {Console} (): return String := perform Console\`get\`() } } in with { {c15: Ask} = force h } in perform c15\`ask\`() `;
  assert.equal(await run(source, constantConsole), "console");
});

await test("a clause may use a subset of the operation effects", () => {
  const source = "cap Console { `get`: () -> return String } cap Ask { `ask`: {Console} () -> return String } fn main {Console} (): return String := with { {c12: Ask} = handler[String] { Ask { `ask`: fn(): return String := return `pure` } } } in perform c12`ask`()";
  checked(source);
});

await test("row-polymorphic operation", async () => {
  const declarations = `type Cb{..e} = {..e} () -> return ()
cap Log { \`log\`: () -> return String }
cap Each { \`each\`: {..e} (f: Cb{..e}) -> return () }
fn pure (): return () := return ()
fn logged {Log} (): return () := let _ = perform Log\`log\`() in return ()
`;
  const valid = `${declarations}fn main (): return () := with { {c14: Each} = handler[()] { Each { \`each\`: fn {..e} (f: Cb{..e}): return () := f() } } } in let _ = perform c14\`each\`(pure) in perform c14\`each\`(logged)`;
  assert.deepEqual(await run(valid.replace("fn main ()", "fn main {Log} ()"), loggedCapabilities), []);
  const unavailable = `${declarations}fn main (): return () := with { {c16: Each} = handler[()] { Each { \`each\`: fn {..e} (f: Cb{..e}): return () := f() } } } in perform c16\`each\`(logged)`;
  assert.throws(() =>{  checked(unavailable); }, /type mismatch: expected thunk Cb, found thunk \{Log\} \(\) -> return \(\)/u);
  const monomorphicClause = `${declarations}fn main (): return () := with { {c17: Each} = handler[()] { Each { \`each\`: fn(f: Cb{..e}): return () := let _ = drop f in return () } } } in perform c17\`each\`(pure)`;
  assert.throws(() =>{  checked(monomorphicClause); }, /handler clause must be polymorphic in effect row '\.\.e'/u);
});

await test("an unconstrained row takes every effect available at the perform site", async () => {
  const source = `cap Console { \`print\`: (String) -> return () }
cap Gen { \`gen\`: {..e} () -> return () }
fn main {Console} (): return () := with { {c18: Gen} = handler[()] { Gen { \`gen\`: fn {..e} (): return () := return () } } } in perform c18\`gen\`() `;
  assert.deepEqual(await run(source), []);
});

await test("an unconstrained row takes every effect available at a plain call site", async () => {
  const source = `cap Console { \`print\`: (String) -> return () }
fn h {..e} (): return () := return ()
fn main {Console} (): return () := h()`;
  assert.deepEqual(await run(source), []);
});

await test("..e takes every available effect except the explicit ones", async () => {
  const declarations = `cap Log { \`write\`: (String) -> return () }
cap Console { \`print\`: (String) -> return () }
fn k {Log, ..e} (): return () := perform Console\`print\`(\`x\`)
`;
  assert.deepEqual(await run(`${declarations}fn main {Log, Console} (): return () := k()`, silentConsole), []);
  assert.throws(
    () =>{  checked(`${declarations}fn main {Log} (): return () := k()`); },
    /capability 'Console' required by call is not available/u,
  );
});

await test("with rejects a handler whose required effects are unavailable", () => {
  const declarations = `cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: {Abort} (String) -> return String }
`;
  const inherited = `${declarations}fn main {Log} (): return String := with { {c19: Exc} = handler[String] { Exc { \`raise\`: fn(error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } } in perform c19\`raise\`(\`boom\`)`;
  // A clause names the enclosing requirement's variable Log, which the handler captures.
  checked(inherited);
  const declared = `${declarations}fn main {Log} (): return String := with { {c20: Exc} = handler[String] { Exc { \`raise\`: fn {Log} (error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } } in perform c20\`raise\`(\`boom\`)`;
  checked(declared);
  const unavailable = `${declarations}fn main (): return String := with { {c21: Exc} = handler[String] { Exc { \`raise\`: fn {Log} (error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } } in perform c21\`raise\`(\`boom\`)`;
  assert.throws(() =>{  checked(unavailable); }, /capability 'Log' required by call is not available/u);
});

await test("a Log cap is shared by console-writing and pure handlers", async () => {
  const source = `cap Console { \`get\`: () -> return String }
cap Log { \`log\`: () -> return String }
fn f {l: Log} (): return String := perform l\`log\`()
fn main {Console} (): return (String, String) := let a = with { {c22: Log} = handler[String] { Log { \`log\`: fn {Console} (): return String := perform Console\`get\`() } } } in f {l: c22} () in let b = with { {c23: Log} = handler[String] { Log { \`log\`: fn(): return String := return \`pure\` } } } in f {l: c23} () in return (a, b)`;
  assert.deepEqual(await run(source, constantConsole), ["console", "pure"]);
});

await test("an inferred handler type prints requirements, provisions, and captures", () => {
  const source = `cap Console { \`print\`: (String) -> return () }
cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: {Abort} (String) -> return String }
fn make {log: Log} (): handler[String] for Exc, Log at {log} := handler[String] { Exc { \`raise\`: fn {Console} (e: String): return String := let copy = dup e in let _ = perform log\`log\`(copy) in abort e }, Log { \`log\`: fn(message: String): return () := let _ = drop message in return () } }`;
  assert.throws(() =>{  checked(source); }, /found handler\[String\] \{Console\} for Exc, Log at \{log\}/u);
});

await test("a row-polymorphic higher-order fn accepts callbacks with different effects", async () => {
  const declarations = `type Cb{..e} = {..e} () -> return String
cap Log { \`log\`: () -> return String }
fn apply {..e} (f: Cb{..e}): return String := f()
fn pure (): return String := return \`pure\`
fn logged {Log} (): return String := perform Log\`log\`()
`;
  const valid = `${declarations}fn main {Log} (): return (String, String) := let a = apply(pure) in let b = apply(logged) in return (a, b)`;
  assert.deepEqual(await run(valid, loggedCapabilities), ["pure", "logged"]);
  assert.throws(() =>{  checked(`${declarations}fn main (): return String := apply(logged)`); }, /type mismatch: expected thunk Cb, found thunk \{Log\} \(\) -> return String/u);
});

await test("a callback with fewer capability parameters is rejected: parameter sets assign only when equal", () => {
  const source = `cap Log { \`log\`: () -> return () }
fn use(f: thunk {l: Log} () -> return ()): return () := let _ = drop f in return ()
fn pure (): return () := return ()
fn main (): return () := use(pure)`;
  assert.throws(() =>{  checked(source); }, /type mismatch/u);
});

await test("a callback with more effects is rejected by a narrower effect set", () => {
  const source = `cap Log { \`log\`: () -> return () }
fn use(f: thunk () -> return ()): return () := let _ = drop f in return ()
fn logged {l: Log} (): return () := perform l\`log\`()
fn main (): return () := use(logged)`;
  assert.throws(() =>{  checked(source); }, /type mismatch: expected thunk \(\) -> return \(\), found thunk \{l: Log\} \(\) -> return \(\)/u);
});

await test("unhandled cap rejected", () => {
  const source = "cap Exc { `raise`: (String) -> return String } fn main (): return String := perform Exc`raise`(`boom`)";
  assert.throws(() =>{  checked(source); }, /capability 'Exc' is not available/u);
});

await test("capability op without perform rejected and perform on plain bundle rejected", () => {
  const direct = "cap Log { `get`: () -> return String } fn main {log: Log} (): return String := {force log}`get`()";
  const bundle = "fn main (): return String := let log = return thunk bundle { `get`: fn(): return String := return `plain` } in perform log`get`()";
  assert.throws(() =>{  checked(direct); }, /unknown value 'log'/u);
  assert.throws(() =>{  checked(bundle); }, /unknown capability 'log'/u);
});

await test("capture escape rejected / at {log} return accepted", () => {
  const declarations = `cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: {Abort} (String) -> return String }
`;
  const body = "handler[String] { Exc { `raise`: fn(error: String): return String := let copy = dup error in let _ = perform log`log`(copy) in abort error } }";
  assert.throws(() =>{  checked(`${declarations}fn make {log: Log} (): handler[String] for Exc := ${body}`); }, /type mismatch/u);
  checked(`${declarations}fn make {log: Log} (): handler[String] for Exc at {log} := ${body}`);
  const escaped = `${declarations}fn escape (): handler[String] for Exc at {log} := handler[String] { Exc { \`raise\`: fn(error: String): return String := abort error } }`;
  assert.throws(() =>{  checked(escaped); }, /capability variable 'log' in capture set is not in scope/u);
});

await test("a thunk capturing a named capability infers its capture set", () => {
  const declaration = "cap Log { `log`: (String) -> return () } ";
  const leak = `${declaration}fn leak {log: Log} (): return thunk return () := return thunk perform log\`log\`(\`x\`)`;
  assert.throws(() =>{  checked(leak); }, /type mismatch/u);
  const captured = `${declaration}fn keep {log: Log} (): return thunk return () at {log} := return thunk perform log\`log\`(\`x\`)`;
  checked(captured);
});

await test("{Exc, Log} handler abort ends whole with", async () => {
  const source = `cap Exc { \`raise\`: {Abort} (String) -> return String }
cap Log { \`log\`: (String) -> return () }
fn main (): return String := with { {c25: Exc, c26: Log} = handler[String] { Exc { \`raise\`: fn(error: String): return String := abort error }, Log { \`log\`: fn(message: String): return () := let _ = drop message in return () } } } in let _ = perform c26\`log\`(\`before\`) in perform c25\`raise\`(\`boom\`)`;
  assert.equal(await run(source), "boom");
});

await test("named capability arg passed by name", async () => {
  const source = `cap Log { \`get\`: () -> return String }
fn read {log: Log} (): return String := perform log\`get\`()
fn main (): return String := with { {chosen: Log} = handler[String] { Log { \`get\`: fn(): return String := return \`named\` } } } in read {log: chosen} ()`;
  assert.equal(await run(source), "named");
});

await test("a named capability argument inside a thunk is captured", () => {
  const declarations = "cap Log { `get`: () -> return String } fn read {log: Log} (): return String := perform log`get`() ";
  const leak = `${declarations}fn leak {log: Log} (): return thunk return String := return thunk read {log: log} ()`;
  assert.throws(() => { checked(leak); }, /type mismatch/u);
  const keep = `${declarations}fn keep {log: Log} (): return thunk return String at {log} := return thunk read {log: log} ()`;
  assert.doesNotThrow(() => { checked(keep); });
});

await test("an inner function effect does not capture the outer capability", () => {
  const source = "cap Log { `get`: () -> return String } fn f {log: Log} (): return thunk return String := return thunk { let inner = return thunk fn {log: Log} (): return String := perform log`get`() in let _ = drop inner in return `ok` }";
  assert.doesNotThrow(() => { checked(source); });
});

// Regression: a handler of a block could not use a cap bound by a later handler, though the bindings of one block are mutually recursive.
await test("a handler clause sees the caps a later handler of the same block binds", () => {
  const source = "cap A { `a`: () -> return String } cap B { `b`: () -> return String } fn main (): return String := with { {x: A} = handler[String] { A { `a`: fn {y: B} (): return String := perform y`b`() } }, {y: B} = handler[String] { B { `b`: fn(): return String := return `b` } } } in perform x`a`()";
  assert.doesNotThrow(() => { checked(source); });
});

// Regression: a clause is a function, and a jump never crosses a function boundary, so a join of the block is not visible from its handler clauses.
await test("a jump from a handler clause is rejected", () => {
  const source = "cap A { `a`: () -> return String } fn main (): return String := with { {x: A} = handler[String] { A { `a`: fn(): return String := jump done() } }, done = join () := return `d` } in perform x`a`()";
  assert.throws(() => { checked(source); }, /jump|unknown join/u);
});

import { checked, run } from "./program.ts";
import type { Capabilities } from "./program.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const outerPick = (): Capabilities => ({ Pick: { pick: (_capabilities: () => Capabilities): string => "outer" } });
const silentConsole = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, _value: string): [] => [] } });
const constantConsole = (): Capabilities => ({ Console: { get: (_capabilities: () => Capabilities): string => "console" } });

await test("an inner with wins when handlers provide the same tag", async () => {
  const source = "cap Pick { `pick`: () -> return String } fn main (): return String := with handler[String] { Pick { `pick`: fn(): return String := return `outer` } } in with handler[String] { Pick { `pick`: fn(): return String := return `inner` } } in perform Pick`pick`()";
  assert.equal(await run(source), "inner");
});

await test("effects required by perform and calls must be available", () => {
  assert.throws(() =>{  checked("cap Console { `print`: (String) -> return () } fn main (): return () := perform Console`print`(`x`)"); }, /capability 'Console' is not available/u);
  const source = "cap Console { `print`: (String) -> return () } fn print {Console} (): return () := perform Console`print`(`x`)\nfn main (): return () := print()";
  assert.throws(() =>{  checked(source); }, /capability 'Console' required by call is not available/u);
});

await test("forcing a thunk requires its effects at the force site", () => {
  const source = "cap Fail { `fail`: (String) -> return String } fn use(t: thunk {Fail} return String): return String := force t\nfn main {Fail} (): return String := use(thunk perform Fail`fail`(`no`))";
  assert.throws(() =>{  checked(source); }, /capability 'Fail' required by call is not available/u);
});

await test("an explicit empty thunk effect set rejects effectful bodies", () => {
  const source = "cap Fail { `fail`: (String) -> return String } fn main {Fail} (): return () := let _ = return { thunk { perform Fail`fail`(`no`) } : thunk {} return String } in return ()";
  assert.throws(() =>{  checked(source); }, /capability 'Fail' is not available/u);
});

await test("__proto__ is an ordinary effect tag", async () => {
  const source = "cap Proto { `__proto__`: (String) -> return String } fn main (): return String := with handler[String] { Proto { `__proto__`: fn(v: String): return String := return v } } in perform Proto`__proto__`(`x`)";
  assert.equal(await run(source), "x");
});

await test("a thunk created outside with uses the handler at force time", async () => {
  const source = "cap Pick { `pick`: () -> return String } fn main {Pick} (): return String := let t = return thunk { perform Pick`pick`() } in with handler[String] { Pick { `pick`: fn(): return String := return `inner` } } in force t";
  assert.equal(await run(source, outerPick), "inner");
});

await test("abort cannot escape through a thunk or local function", () => {
  const thunk = "cap A { `a`: () -> return () } fn main (): return () := with handler[()] { A { `a`: fn(): return () := force thunk { abort () } } } in perform A`a`()";
  const fn = "cap A { `a`: () -> return () } fn main (): return () := with handler[()] { A { `a`: fn(): return () := let f = return thunk fn(): return () := abort () in {force f}() } } in perform A`a`()";
  assert.throws(() =>{  checked(thunk); }, /abort is only allowed directly in a handler clause/u);
  assert.throws(() =>{  checked(fn); }, /abort is only allowed directly in a handler clause/u);
});

await test("abort outside a handler clause is rejected", () => {
  assert.throws(() =>{  checked("fn main (): return () := abort ()"); }, /abort is only allowed directly in a handler clause/u);
});

await test("with requires its body to return the handler result type", () => {
  assert.throws(() =>{  checked("fn main (): return String := with handler[String] {} in return ()"); }, /expected return String, found return \(\)/u);
});

await test("traceableError captured log", async () => {
  const output: string[] = [];
  const effects = (): Capabilities => ({ Sink: { write: (_capabilities: () => Capabilities, value: string): [] => { output.push(value); return []; } } });
  const source = `cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: (String) -> return String }
cap Sink { \`write\`: (String) -> return () }
fn traceableError {log: Log} (): handler[String] {Sink} for Exc at {log} := handler[String] { Exc { \`raise\`: fn {Sink} (error: String): return String := let copy = dup error in let _ = perform log\`log\`(copy) in abort error } }
fn main {Sink} (): return String := with {log: Log} = handler[String] { Log { \`log\`: fn {Sink} (message: String): return () := let _ = perform Sink\`write\`(message) in return () } } in with handler[String] { Log { \`log\`: fn {Sink} (message: String): return () := let _ = drop message in perform Sink\`write\`(\`B:\`) } } in with traceableError {log: log} () in perform Exc\`raise\`(\`boom\`)`;
  assert.equal(await run(source, effects), "boom");
  assert.deepEqual(output, ["boom"]);
});

await test("a handler clause performs its required cap at the with site", async () => {
  const source = `cap Console { \`get\`: () -> return String }
cap Log { \`log\`: () -> return String }
fn f {Log} (): return String := perform Log\`log\`()
fn main (): return String := with handler[String] { Console { \`get\`: fn(): return String := return \`A\` } } in let h = return thunk handler[String] { Log { \`log\`: fn {Console} (): return String := perform Console\`get\`() } } in with force h in with handler[String] { Console { \`get\`: fn(): return String := return \`B\` } } in f()`;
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
fn main (): return String := with handler[String] { Console { \`get\`: fn(): return String := return \`A\` } } in let h = return thunk handler[String] { Ask { \`ask\`: fn {Console} (): return String := perform Console\`get\`() } } in with force h in with handler[String] { Console { \`get\`: fn(): return String := return \`B\` } } in perform Ask\`ask\`() `;
  assert.equal(await run(source), "B");
});

await test("a clause may use a subset of the operation effects", () => {
  const source = "cap Console { `get`: () -> return String } cap Ask { `ask`: {Console} () -> return String } fn main (): return String := with handler[String] { Ask { `ask`: fn(): return String := return `pure` } } in with handler[String] { Console { `get`: fn(): return String := return `unused` } } in perform Ask`ask`()";
  checked(source);
});

await test("row-polymorphic operation", async () => {
  const declarations = `type Cb{..e} = {..e} () -> return ()
cap Log { \`log\`: () -> return String }
cap Each { \`each\`: {..e} (f: thunk Cb{..e}) -> return () }
fn pure (): return () := return ()
fn logged {Log} (): return () := let _ = perform Log\`log\`() in return ()
`;
  const valid = `${declarations}fn main (): return () := with handler[()] { Each { \`each\`: fn {..e} (f: thunk Cb{..e}): return () := {force f}() } } in let _ = perform Each\`each\`(pure) in with handler[()] { Log { \`log\`: fn(): return String := return \`logged\` } } in perform Each\`each\`(logged)`;
  assert.deepEqual(await run(valid), []);
  const unavailable = `${declarations}fn main (): return () := with handler[()] { Each { \`each\`: fn {..e} (f: thunk Cb{..e}): return () := {force f}() } } in perform Each\`each\`(logged)`;
  assert.throws(() =>{  checked(unavailable); }, /type mismatch: expected thunk Cb\{Each\}, found thunk \{Log\} \(\) -> return \(\)/u);
  const monomorphicClause = `${declarations}fn main (): return () := with handler[()] { Each { \`each\`: fn(f: thunk Cb{..e}): return () := let _ = drop f in return () } } in perform Each\`each\`(pure)`;
  assert.throws(() =>{  checked(monomorphicClause); }, /handler clause must be polymorphic in effect row '\.\.e'/u);
});

await test("an unconstrained row takes every effect available at the perform site", async () => {
  const source = `cap Console { \`print\`: (String) -> return () }
cap Gen { \`gen\`: {..e} () -> return () }
fn main {Console} (): return () := with handler[()] { Gen { \`gen\`: fn {..e} (): return () := return () } } in perform Gen\`gen\`() `;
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
cap Exc { \`raise\`: (String) -> return String }
`;
  const inherited = `${declarations}fn main {Log} (): return String := with handler[String] { Exc { \`raise\`: fn(error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } in perform Exc\`raise\`(\`boom\`)`;
  assert.throws(() =>{  checked(inherited); }, /capability 'Log' is not available/u);
  const declared = `${declarations}fn main {Log} (): return String := with handler[String] { Exc { \`raise\`: fn {Log} (error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } in perform Exc\`raise\`(\`boom\`)`;
  checked(declared);
  const unavailable = `${declarations}fn main (): return String := with handler[String] { Exc { \`raise\`: fn {Log} (error: String): return String := let copy = dup error in let _ = perform Log\`log\`(copy) in abort error } } in perform Exc\`raise\`(\`boom\`)`;
  assert.throws(() =>{  checked(unavailable); }, /capability 'Log' required by call is not available/u);
});

await test("a Log cap is shared by console-writing and pure handlers", async () => {
  const source = `cap Console { \`get\`: () -> return String }
cap Log { \`log\`: () -> return String }
fn f {Log} (): return String := perform Log\`log\`()
fn main {Console} (): return (String, String) := let a = with handler[String] { Log { \`log\`: fn {Console} (): return String := perform Console\`get\`() } } in f() in let b = with handler[String] { Log { \`log\`: fn(): return String := return \`pure\` } } in f() in return (a, b)`;
  assert.deepEqual(await run(source, constantConsole), ["console", "pure"]);
});

await test("an inferred handler type prints requirements, provisions, and captures", () => {
  const source = `cap Console { \`print\`: (String) -> return () }
cap Log { \`log\`: (String) -> return () }
cap Exc { \`raise\`: (String) -> return String }
fn make {log: Log} (): handler[String] for Exc, Log at {log} := handler[String] { Exc { \`raise\`: fn {Console} (e: String): return String := let copy = dup e in let _ = perform log\`log\`(copy) in abort e }, Log { \`log\`: fn(message: String): return () := let _ = drop message in return () } }`;
  assert.throws(() =>{  checked(source); }, /found handler\[String\] \{Console\} for Exc, Log at \{log\}/u);
});

await test("a row-polymorphic higher-order fn accepts callbacks with different effects", async () => {
  const declarations = `type Cb{..e} = {..e} () -> return String
cap Log { \`log\`: () -> return String }
fn apply {..e} (f: thunk Cb{..e}): return String := {force f}()
fn pure (): return String := return \`pure\`
fn logged {Log} (): return String := perform Log\`log\`()
`;
  const valid = `${declarations}fn main (): return (String, String) := let a = apply(pure) in let b = with handler[String] { Log { \`log\`: fn(): return String := return \`logged\` } } in apply(logged) in return (a, b)`;
  assert.deepEqual(await run(valid), ["pure", "logged"]);
  assert.throws(() =>{  checked(`${declarations}fn main (): return String := apply(logged)`); }, /type mismatch: expected thunk Cb\{\}, found thunk \{Log\} \(\) -> return String/u);
});

await test("a callback with fewer effects is assignable to a wider effect set", () => {
  const source = `cap Log { \`log\`: () -> return () }
fn use(f: thunk {Log} () -> return ()): return () := let _ = drop f in return ()
fn pure (): return () := return ()
fn main {Log} (): return () := use(pure)`;
  checked(source);
});

await test("a callback with more effects is rejected by a narrower effect set", () => {
  const source = `cap Log { \`log\`: () -> return () }
fn use(f: thunk () -> return ()): return () := let _ = drop f in return ()
fn logged {Log} (): return () := perform Log\`log\`()
fn main {Log} (): return () := use(logged)`;
  assert.throws(() =>{  checked(source); }, /type mismatch: expected thunk \(\) -> return \(\), found thunk \{Log\} \(\) -> return \(\)/u);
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
cap Exc { \`raise\`: (String) -> return String }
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
  const source = `cap Exc { \`raise\`: (String) -> return String }
cap Log { \`log\`: (String) -> return () }
fn main (): return String := with handler[String] { Exc { \`raise\`: fn(error: String): return String := abort error }, Log { \`log\`: fn(message: String): return () := let _ = drop message in return () } } in let _ = perform Log\`log\`(\`before\`) in perform Exc\`raise\`(\`boom\`)`;
  assert.equal(await run(source), "boom");
});

await test("named capability arg passed by name", async () => {
  const source = `cap Log { \`get\`: () -> return String }
fn read {log: Log} (): return String := perform log\`get\`()
fn main (): return String := with {chosen: Log} = handler[String] { Log { \`get\`: fn(): return String := return \`named\` } } in read {log: chosen} ()`;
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

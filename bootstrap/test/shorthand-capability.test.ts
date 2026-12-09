import { allocDeclarations, checked, run } from "./program.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const log = "cap Log { `log`: fn () -> return String } ";
const handler = "handler[String] { Log { `log`: fn(): return String := return `ok` } }";

// Regression: `{Log}` is `{Log: Log}`, but the variable `Log` was never bound, so a with-bound capability could not be handed to a function requiring `{Log}` and a thunk could not perform `Log` inside it.
await test("the shorthand {Log} binds the variable Log, and a call may hand it another capability by {Log: l}", async () => {
  const use = "fn use {Log} (): return String := perform Log`log`() ";
  assert.equal(await run(`${log}${use}fn main (): return String := with { {l: Log} = ${handler} } in use {Log: l} ()`, () => ({})), "ok");
  checked(`${log}${allocDeclarations}fn use {Log, Alloc} (): return String := let k = return thunk perform Log\`log\`() in force k`);
});

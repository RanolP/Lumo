import { checked, run } from "./program.ts";
import type { Capabilities } from "./program.ts";
import assert from "node:assert/strict";
import { parse } from "#src/parse.ts";
import { print } from "#src/print.ts";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const load = async (name: string): Promise<string> => {
  const source = await readFile(new URL(`fixtures/${name}.ltir`, import.meta.url), "utf8");
  return source;
};

await test("a clause of an operation without Abort cannot abort", async () => {
  const source = await load("rejected-abort-in-clause-without-abort");
  assert.throws(() => { checked(source); }, /abort is not allowed in the clause of Log`log`: the operation's effect set lacks Abort/u);
});

await test("a clause of an operation without Abort cannot reach a cap that has an aborting operation", async () => {
  const source = await load("rejected-clause-reaches-aborting-cap");
  assert.throws(() => { checked(source); }, /the clause of Free`free` cannot reach capability 'Stop'/u);
});

await test("Abort is reserved: it cannot be declared as a cap or written in a function's effect set", async () => {
  const declared = await load("rejected-cap-named-abort");
  assert.throws(() => { checked(declared); }, /Abort is a builtin capability and cannot be declared/u);
  const source = await load("rejected-abort-in-fn-effect-set");
  assert.throws(() => { checked(source); }, /only a cap operation's effect set may list/u);
});

await test("a non-aborting operation whose clause performs only a non-aborting cap is accepted and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("free-clause-non-aborting"), capabilities);
  assert.deepEqual(printed, ["freed"]);
});

await test("a clause of an operation without Abort cannot force a thunk that aborts to an enclosing clause", async () => {
  const source = await load("rejected-clause-forces-outer-clause-abort");
  assert.throws(() => { checked(source); }, /the clause of Log`log` holds a value that aborts to an enclosing clause/u);
});

await test("a clause of an operation without Abort cannot perform through a captured variable of a cap with an aborting operation", async () => {
  const source = await load("rejected-clause-captures-aborting-cap");
  assert.throws(() => { checked(source); }, /the clause of Free`free` cannot reach capability 'Stop'/u);
});

await test("an operation without Abort rejects a thunk argument that captures a variable of a cap with an aborting operation", async () => {
  const source = await load("rejected-op-arg-thunk-captures-aborting-cap");
  assert.throws(() => { checked(source); }, /operation 'Free`free' lacks Abort, but its argument is a thunk that captures capability variable 's'/u);
});

await test("an operation without Abort rejects a thunk argument that aborts to an enclosing clause", async () => {
  const source = await load("rejected-op-arg-thunk-aborts-to-enclosing-clause");
  assert.throws(() => { checked(source); }, /operation 'Log`log' lacks Abort, but its argument is a thunk that aborts to an enclosing clause \(scope/u);
});

await test("an operation with Abort accepts a thunk argument that captures a variable of an aborting cap and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("op-arg-thunk-captures-aborting-cap-to-aborting-op"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
});

await test("an operation without Abort accepts a thunk argument that captures only a non-aborting cap", async () => {
  checked(await load("op-arg-thunk-captures-non-aborting-cap"));
});

await test("an aborting thunk passed to a plain fn is accepted and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("fn-arg-thunk-captures-aborting-cap"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
});

// Regression: the printer dropped the Abort that parsing takes out of an operation's effect set, so a printed cap read back as non-aborting.
await test("an aborting operation prints its Abort and reads back unchanged", () => {
  for (const source of ["cap R { `r`: forall T. {Abort} (T) -> return T }", "cap Log { `l`: () -> return () }\ncap R { `r`: {Abort, e: Log} (String) -> return () }"]) {
    const printed = print(parse(source));
    assert.match(printed, /\{Abort/u);
    assert.equal(print(parse(printed)), printed);
  }
});

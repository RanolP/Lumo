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

await test("a clause of an operation that is not fn! cannot abort", async () => {
  const source = await load("rejected-abort-in-clause-without-abort");
  assert.throws(() => { checked(source); }, /abort is not allowed in the clause of Log`log`: the operation is not fn!/u);
});

await test("a clause of an operation that is not fn! cannot reach a cap that has an aborting operation", async () => {
  const source = await load("rejected-clause-reaches-aborting-cap");
  assert.throws(() => { checked(source); }, /the clause of Free`free` cannot reach capability 'Stop'/u);
});

await test("Abort is reserved: it cannot be declared as a cap or listed in an effect set", async () => {
  const declared = await load("rejected-cap-named-abort");
  assert.throws(() => { checked(declared); }, /Abort is a builtin capability and cannot be declared/u);
  const source = await load("rejected-abort-in-fn-effect-set");
  assert.throws(() => { checked(source); }, /mark an operation that may abort with fn! instead of listing Abort/u);
});

await test("a non-aborting operation whose clause performs only a non-aborting cap is accepted and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("free-clause-non-aborting"), capabilities);
  assert.deepEqual(printed, ["freed"]);
});

await test("a clause of an operation that is not fn! cannot force a thunk that aborts to an enclosing clause", async () => {
  const source = await load("rejected-clause-forces-outer-clause-abort");
  assert.throws(() => { checked(source); }, /the clause of Log`log` forces a thunk! that may abort, but the operation is not fn!/u);
});

await test("a clause of an operation that is not fn! cannot perform through a captured variable of a cap with an aborting operation", async () => {
  const source = await load("rejected-clause-captures-aborting-cap");
  assert.throws(() => { checked(source); }, /the clause of Free`free` cannot reach capability 'Stop'/u);
});

await test("an operation that is not fn! rejects a thunk argument that captures a variable of a cap with an aborting operation", async () => {
  const source = await load("rejected-op-arg-thunk-captures-aborting-cap");
  assert.throws(() => { checked(source); }, /operation 'Free`free' is not fn!, but its argument is a thunk that captures capability variable 's'/u);
});

await test("an operation that is not fn! rejects a thunk argument that aborts to an enclosing clause", async () => {
  const source = await load("rejected-op-arg-thunk-aborts-to-enclosing-clause");
  assert.throws(() => { checked(source); }, /operation 'Log`log' is not fn!, but its argument is a thunk that aborts to an enclosing clause \(scope/u);
});

await test("an operation that is fn! accepts a thunk argument that captures a variable of an aborting cap and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("op-arg-thunk-captures-aborting-cap-to-aborting-op"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
});

await test("an operation that is not fn! accepts a thunk argument that captures only a non-aborting cap", async () => {
  checked(await load("op-arg-thunk-captures-non-aborting-cap"));
});

await test("an aborting thunk passed to a plain fn is accepted and runs", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("fn-arg-thunk-captures-aborting-cap"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
});

await test("function and thunk types are written with fn and fn!, and a thunk! is written only before return", () => {
  assert.throws(() => { parse("fn f (g: (String) -> return String): return String := g(`x`)"); }, /a function type is written 'fn \(A\) -> R'/u);
  assert.throws(() => { parse("fn f (g: thunk! fn () -> return String): return String := return `x`"); }, /thunk! is written only before 'return T'/u);
  const source = "fn f (g: thunk fn! () -> return String, h: thunk! return String): return String := return `x`";
  const printed = print(parse(source));
  assert.equal(print(parse(printed)), printed);
  assert.match(printed, /thunk fn! \(\) -> return String, h: thunk! return String/u);
});

// A computation that cannot abort may stand where one that may abort is expected, not the other way.
await test("a thunk may be handed where a thunk! is expected", () => {
  checked("fn take (f: thunk! return String): return String := force f\nfn main (): return String := take(thunk return `x`)");
});

// Regression: a thunk received as a fn parameter had no captures, so passing it on to an operation that is not fn! let its abort escape the clause; the thunk! mark makes both ends visible in the types.
await test("an aborting thunk cannot go where a thunk is expected, and a thunk! cannot be handed to an operation that is not fn!", async () => {
  const call = await load("rejected-aborting-thunk-passed-to-thunk-param");
  assert.throws(() => { checked(call); }, /type mismatch: expected thunk return String, found thunk! return String/u);
  const perform = await load("rejected-thunk-bang-param-passed-to-non-fn-bang-op");
  assert.throws(() => { checked(perform); }, /operation 'Free`free' is not fn!, but its argument is a value of type thunk! return String at \{@\d+\} that may abort/u);
});

// Regression: the abort mark was read from a thunk's outer flag only, so a thunk fn!, a tuple holding a thunk! and a captured thunk! value each carried an abort into a non-fn! operation or clause.
await test("an operation or clause that is not fn! cannot take or hold anything that may abort", async () => {
  const fnBang = await load("rejected-op-arg-thunk-fnbang-to-non-fnbang-op");
  assert.throws(() => { checked(fnBang); }, /operation 'Free`free' is not fn!, but its argument is a value of type thunk fn! \(\) -> return String/u);
  const tuple = await load("rejected-op-arg-tuple-hides-thunk-bang");
  assert.throws(() => { checked(tuple); }, /operation 'Free`free' is not fn!, but its argument is a value of type \(thunk! return String/u);
  const clause = await load("rejected-clause-holds-thunk-bang");
  assert.throws(() => { checked(clause); }, /the clause of Free`free` holds a value of type thunk! return String at \{@\d+\} that may abort, but the operation is not fn!/u);
});

// Regression: the abort mark of an alias-written operation type was read before the alias expanded, so a clause that aborts was rejected.
await test("an operation whose type is an alias of an fn! type is aborting", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("alias-op-abort-clause"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
});

// Regression: a clause that received its thunk! through a type argument held no abort in its written type, so a non-fn! operation's clause forced it; the force itself is what a non-fn! clause may not do.
await test("a clause of an operation that is not fn! cannot force a thunk! it received as a generic argument", async () => {
  const source = await load("rejected-clause-forces-thunk-bang-through-generic-arg");
  assert.throws(() => { checked(source); }, /the clause of Run\[thunk! return String\]`run` forces a thunk! that may abort, but the operation is not fn!/u);
});

// Regression: a thunk holding a forall function was marked thunk!, which has no notation; the mark belongs on the function inside the forall.
await test("an aborting thunk of a polymorphic function marks the function, and an aborting handler thunk is undecided", async () => {
  const printed: string[] = [];
  const capabilities = (): Capabilities => ({ Console: { print: (_capabilities: () => Capabilities, value: string): [] => { printed.push(value); return []; } } });
  await run(await load("thunk-forall-alias-aborting"), capabilities);
  assert.deepEqual(printed, ["stopped"]);
  const handler = await load("rejected-aborting-handler-thunk");
  assert.throws(() => { checked(handler); }, /the notation for an aborting handler or bundle thunk is undecided/u);
});

// Regression: the printer once dropped the abort mark of an operation, so a printed cap read back as non-aborting.
await test("an aborting operation prints its fn! and reads back unchanged", () => {
  for (const source of ["cap R { `r`: forall T. fn! (T) -> return T }", "cap Log { `l`: fn () -> return () }\ncap R { `r`: fn! {e: Log} (String) -> return () }"]) {
    const printed = print(parse(source));
    assert.match(printed, /fn!/u);
    assert.equal(print(parse(printed)), printed);
  }
});

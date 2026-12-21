import { suite, test } from "node:test";
import type { Variant } from "./allocations.ts";
import { allocated } from "./allocations.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readdir } from "node:fs/promises";
import { reported } from "./reported.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};

const run = async (target: "ts" | "c", file: string, statistics = false): Promise<{ stdout: string; stderr: string }> => {
  const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined, LUMO_STATS: statistics ? "1" : undefined });
  return { stdout, stderr };
};

// The C backend tests compile through zig; without it they are skipped with the reason.
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

// Regression: consuming each unique list node must move its tail, so mapping reuses every cell instead of allocating
// Another list. Doubling the list adds only the input's cells: strings, capabilities and nil are static, and the String
// Joining main's heads grows in place.
const mapped = (cells: number): Variant => ({ printed: "mapped\n".repeat(cells), replacements: [["build(`101`)", `build(\`${String(cells + 1)}\`)`]] });
await test("mapping a unique list reuses every cell", { skip: unlessZig("C FBIP map test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "fbip-map.ltir");
  const length = 100;
  const { stdout } = await run("ts", file);
  assert.equal(stdout, "mapped\n".repeat(length));
  assert.equal(await allocated(file, "twice", mapped(length + length)) - await allocated(file, "once", mapped(length)), length);
});

// Regression: shared extraction must retain its tail, and unused tokens must be freed on every control-flow exit; only
// Equal concrete sizes may reuse. A token left unfreed stays live, and a tail not retained is freed early.
await test("mu reuse preserves sharing and frees unused tokens on normal, abort, tail and jump exits", { skip: unlessZig("C FBIP exits test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "fbip-exits.ltir");
  const typescript = await run("ts", file);
  const compiled = await run("c", file);
  assert.equal(typescript.stdout, "reuse exits\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.equal(compiled.stderr, "lumo: 0 live objects\n");
});

// Regression: a token left behind by a normally completed with leaked when a later abort skipped its obsolete boundary.
await test("a completed with releases its reuse tokens before a later abort", { skip: unlessZig("C FBIP with abort test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "fbip-with-abort.ltir");
  const typescript = await run("ts", file);
  const compiled = await run("c", file);
  assert.equal(typescript.stdout, "done\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.equal(compiled.stderr, "lumo: 0 live objects\n");
});

// Regression: a comparison built its impl's handler on the heap at every call, five allocations a step. Half the steps
// Allocate no fewer.
await test("a comparison in a loop allocates nothing per step on the C target", { skip: unlessZig("C compare loop test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "compare-loop.lumo");
  const { stdout } = await run("ts", file);
  assert.equal(stdout, "counted\n");
  const half = await allocated(file, "half", { printed: stdout, replacements: [["n == 200", "n == 100"], ["count(0) == 200", "count(0) == 100"]] });
  assert.equal(await allocated(file, "full", { printed: stdout }) - half, 0);
});

// Concat reuses the Block of a left String nothing else holds, so appending more to it allocates nothing more.
await test("appending to a unique String grows its buffer in place on the C target", { skip: unlessZig("C String concat test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "string-concat.lumo");
  const more = 4;
  const { stdout } = await run("ts", file);
  assert.equal(stdout, "xyz\u{1F600}\0한글\n");
  const appends = '  let s = core.concat(s, "z");\n'.repeat(more);
  const appended = await allocated(file, "appended", { printed: stdout.replace("\n", `${"z".repeat(more)}\n`), replacements: [["  s\n}", `${appends}  s\n}`]] });
  assert.equal(appended - await allocated(file, "as-is", { printed: stdout }), 0);
});

// Regression: an inner match freed the outer cons arm's token, doubling allocations while mapping a unique list.
// Doubling the list adds only the input's cells.
await test("a nested match preserves the outer arm's reuse token", { skip: unlessZig("C FBIP nested match test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "fbip-nested-match.ltir");
  const length = 10;
  const { stdout } = await run("ts", file);
  assert.equal(stdout, "ok\n");
  const sized = (cells: number): Variant => ({ printed: stdout, replacements: [["build(`11`)", `build(\`${String(cells + 1)}\`)`]] });
  assert.equal(await allocated(file, "twice", sized(length + length)) - await allocated(file, "once", sized(length)), length);
});

// Regression: widening a numeral-tag sum copied its interned tag ID instead of the numeral's integer value.
await test("a numeral-tag sum widens to its integer value on both targets", { skip: unlessZig("C numeral-tag widening test") }, async () => {
  await Promise.all(["tagwiden2.ltir", "tagwiden-handler.ltir"].map(async (fixture) => {
    const file = path.resolve(root, "test", "fixtures", fixture);
    const [typescript, compiled] = [await run("ts", file), await run("c", file)];
    assert.match(typescript.stdout, /^(?:done\n)+$/u);
    assert.equal(compiled.stdout, typescript.stdout);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  }));
});

await test("a generic capture keeps its compound witness after its factory returns", { skip: unlessZig("C generic capture test") }, async () => {
  const compiled = await run("c", path.resolve(root, "test", "fixtures", "generic-capture.ltir"));
  assert.equal(compiled.stdout, "captured\nwitness survived\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

await test("overflowing native Add terminates through Trap", { skip: unlessZig("C integer overflow test") }, async () => {
  await assert.rejects(run("c", path.resolve(root, "test", "fixtures", "integer-overflow.lumo")), /lumo: integer overflow/u);
});

await test("subtracting below an unsigned minimum, dividing by zero and dividing a signed minimum by -1 terminate through Trap", { skip: unlessZig("C integer trap test") }, async () => {
  await assert.rejects(run("c", path.resolve(root, "test", "fixtures", "integer-underflow.lumo")), /lumo: integer overflow/u);
  await assert.rejects(run("c", path.resolve(root, "test", "fixtures", "division-by-zero.lumo")), /lumo: division by zero/u);
  await assert.rejects(run("c", path.resolve(root, "test", "fixtures", "division-overflow.lumo")), /lumo: integer overflow/u);
});
await suite("C backend matches TypeScript and releases every runnable example value", { skip: unlessZig("C backend integration test") }, async () => {
  const javascriptResultExamples: ReadonlySet<string> = new Set(["generic-mutual-tail.ltir", "tag-record-to-int-record.ltir", "tag-list-to-int-list.ltir"]);
  const files = await readdir(path.resolve(root, "examples"));
  const examples = files.filter((file) => /\.(?:ltir|lmir|lumo)$/u.test(file) && !javascriptResultExamples.has(file)).toSorted();
  // Tests inside a suite run one after another, in registration order.
  await Promise.all(examples.map(async (example) => {
    await test(example, async () => {
      const file = path.resolve(root, "examples", example);
      const [typescript, compiled] = [await run("ts", file), await run("c", file)];
      assert.equal(compiled.stdout, typescript.stdout);
      assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
    });
  }));
});

// Regression: a closure made inside a handler clause was called with boundary 0, so its abort escaped the handler and the program failed.
await test("a thunk that aborts inside a handler clause aborts to its handler on both targets", { skip: unlessZig("C backend clause abort test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "abort-in-clause-thunk.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "aborted\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a computation parameter is passed as a closure, so calling it twice must neither leak nor double-free it.
await test("a computation parameter is called twice on both targets", { skip: unlessZig("C backend computation parameter test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "computation-param.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: LMIR lowering gave a computation parameter a dup before each call, so the frame-owned closure leaked one reference.
await test("a computation parameter called twice in LMIR releases every object on the C target", { skip: unlessZig("C backend computation parameter LMIR test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "computation-param-twice.lmir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a thunk parameter is a managed value, so the frame must not also own it; the frame's own per-read dup stacked on lowering's dup and leaked the thunk.
await test("a thunk parameter forced twice in LMIR releases every object on the C target", { skip: unlessZig("C backend thunk parameter LMIR test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "thunk-param-twice.lmir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

await test("abort through an intermediate function releases its live string", { skip: unlessZig("C backend abort integration test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "abort-intermediate.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "aborted\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: the consumption re-check demanded every live name before an abort inside a with body.
// Lowering drops there only the names the body owns and leaves the rest to the with, so the lowered program failed its own check.
await test("an abort inside a with body leaves the names outside it to the with", { skip: unlessZig("C backend abort integration test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "abort-in-inner-with-keeps-outer.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "aborted\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: the perform dropped every live name on abort, including `held`, which the with catching it hands to the code after it.
await test("an abort caught by a with in the same function keeps the names bound outside it", { skip: unlessZig("C backend abort integration test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "abort-caught-keeps-outer.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "aborted\nheld\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a cap declared with type parameters, `cap Raise[E]`, could not be declared, handled as Raise[String], or performed.
await test("a cap with a type parameter is handled and performed at a type argument on both targets", { skip: unlessZig("C backend cap type argument test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "cap-type-argument.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "boom\n");
  assert.equal(compiled.stdout, "boom\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: `return !` was not a type, so a cap op that never returns could not be declared as such.
await test("a cap op declared return ! is aborted through on both targets", { skip: unlessZig("C backend never type test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "never-cap.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "boom\n");
  assert.equal(compiled.stdout, "boom\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: keying capabilities by cap name alone sends a Raise[String] perform to the innermost Raise[i64] handler.
await test("Raise[String] and Raise[i64] in one function each reach their own handler on both targets", { skip: unlessZig("C backend cap instance test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "cap-two-instances.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "int handler\nfrom string\nfirst\nint handler\nfrom string\nsecond\n");
  assert.equal(compiled.stdout, "int handler\nfrom string\nfirst\nint handler\nfrom string\nsecond\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a tail call passed its arguments in an array on the caller's stack, which the musttail call had already released.
// The second handled() is main's tail call; handled's frame, made larger by its two withs, overwrote the array before handled read its argument, and the program segfaulted.
await test("a tail call's arguments outlive the caller's frame", { skip: unlessZig("C backend tail call test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "tail-call-arguments.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "int handler\nint handler\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a clause could not use the cap of another handler of its block, because each handler took its required evidence at install.
// A clause of the second handler performs the first's cap, and a clause of the third performs the second's; the required slots borrow, so the block must still release every object.
await test("handlers of one block use the caps of earlier handlers on both targets", { skip: unlessZig("C backend mutual handler test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "with-handlers-mutual.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "hi\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a fn type parameter as a cap type argument, `Raise[E]`, was rejected, and its runtime slot would have been the unresolved `Raise[E]`.
const genericCaps: readonly (readonly [string, string])[] = [
  ["generic-cap-argument", "boom\n"],
  ["generic-cap-two-instantiations", "int handler\nfrom string\n"],
  ["generic-two-params", "string handler\nint handler\n"],
  ["generic-handler-call-through", "outer String handler\nlocal E handler\nafter\n"],
  ["generic-handler-order-misbind", "A handler\n"],
  ["generic-handler-order-named", "A handler\n"],
  ["generic-handler-order-type-confusion", "A handler\n"],
  ["generic-clause-required-basic", "LOG-A\nasked\n"],
  ["generic-clause-required-nested", "LOG-B\nLOG-A (with-site of Ask handler)\nasked\n"],
  ["generic-fnthunk-key-substituted", "String handler\n"],
  ["generic-resolve-closure-outside", "local E handler\nafter\n"],
  ["generic-cap-global-as-value", "via value\n"],
  ["generic-cap-two-fn-expanding", "ok\n"],
  ["generic-polyrec-grow", "ok\n"],
  ["generic-polyrec-two-fns", "g base\n"],
  // Regression: a clause's named requirement passed as a named cap argument crashed both emitters, since it is evidence, not a variable.
  ["clause-requirement-as-cap-argument", "hi\n"],
  // Guard: a clause performs the variable of an earlier handler of its block, also when that handler comes from a factory call, whose caps no literal lists.
  // Regression: `relay(): handler[String] for B, A := original()` listed its caps in another order than the bundle it returns, so destructuring it handed `a` the bundle of B.
  ["handler-relay-reordered", "from A\n"],
  ["with-earlier-sibling-perform", "from B\n"],
  ["with-earlier-sibling-factory", "from B\n"],
  // Regression: an abort raised while a later entry of a with installed, caught by that same with, escaped it and leaked the entries installed before (JS ran the installation outside the try; C jumped to the enclosing label).
  ["with-abort-while-installing", "stopped\n"],
  // Guard: an operation without Abort has a clause that performs a non-aborting cap, as an allocator's free does.
  ["free-clause-non-aborting", "freed\n"],
  // Regression: a jump to a join of an enclosing with, from inside a nested with, went past the nested block's drops and leaked its installed handler on C.
  ["jump-out-of-with", "joined\n"],
  // Regression: a closure owns its captures, but its body passed a captured value or a nested closure's capture on without a duplicate, so the callee freed what the closure dropped again, printing garbage; a closure also kept a with-bound capability without holding it.
  ["closure-consumes-captured-value", "hi\n"],
  // Regression: a computation parameter was consumed by each call, so one that was never called leaked and one called twice was released twice; the function's frame now owns it and releases it on every exit.
  ["computation-param-unused", "twice\ntwice\n"],
  // Regression: abort-owed names were computed only for lowered programs, so an abort caught by a with leaked the live names of a program written as LTIR.
  // Guard: a closure literal passed straight to a computation parameter, never called or called twice, with and without captures.
  ["computation-param-literal", "lit\nlit\n"],
  ["computation-param-literal-captures", "cap\ncap\n"],
  ["abort-leaves-live-name", "stopped\n"],
  ["with-abort-while-installing-keeps-names", "stopped\nheld\n"],
  ["clause-requirement-forced-as-cap-argument", "hi\n"],
  // Regression: a thunk read the capabilities it was forced with instead of those of the function that made it, so a requirement or sibling cap reached through evidence was missing (JS crashed, C read the wrong bundle).
  ["thunk-forced-in-requiring-function", "direct\n"],
  ["thunk-captures-requirement-fn-param", "ok2\n"],
  ["thunk-in-clause-captures-requirement", "inclause\nr\n"],
  ["thunk-forced-inside-thunk", "direct\n"],
  ["thunk-hands-requirement-to-call", "viacall\n"],
  ["thunk-in-clause-uses-earlier-sibling", "from B\n"],
  ["thunk-in-clause-earlier-sibling-requirement", "from B\n"],
];
await Promise.all(genericCaps.map(async ([fixture, expected]) => { await test(`generic cap argument fixture ${fixture} runs the same on both targets`, { skip: unlessZig("C backend generic cap argument test") }, async () => {
    const file = path.resolve(root, "test", "fixtures", `${fixture}.ltir`);
    const [typescript, compiled] = [await run("ts", file), await run("c", file)];
    assert.equal(typescript.stdout, expected);
    assert.equal(compiled.stdout, expected);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  });
}));

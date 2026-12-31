import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";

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

const run = async (target: "ts" | "c", file: string): Promise<{ stdout: string; stderr: string }> => {
  const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
  return { stdout, stderr };
};

// The C backend tests compile through zig; without it they are skipped with the reason.
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

// Regression: a top-level function passed as a function value was called with its caller's evidence record, so inc
// Read another cap's slot as IntAdd; its result is the program's result, so a wrong call cannot be discarded.
await test("a function value of a top-level function reads its own evidence on both targets", { skip: unlessZig("C backend function value evidence test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "fn-value-evidence.lumo");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "42\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a handler's function value holds a local two clauses read, and it held the one reference of the two the
// Clauses were counted for, so the other leaked.
await test("two clauses of a with that read one local leave no object live on both targets", { skip: unlessZig("C backend shared capture test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "clauses-share-capture.lumo");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "42\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: a plain fn passed where a fn! value is expected is called in the aborting convention, and an abort after it,
// From a handler clause written as a plain fn under a fn! operation, reaches the with's catch instead of trapping.
await test("a plain function value converted to fn! keeps the abort path to its catch on both targets", { skip: unlessZig("C backend converted function value test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "plain-fn-value-converted-to-fn-bang.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "caught\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression guard: may-abort is decided per cap, so a cap with no fn! operation still aborts when one of its
// Operations requires a cap that does; were Reg judged non-aborting, the abort from Stop would be dropped.
await test("an abort through a cap that requires an aborting cap reaches its catch on both targets", { skip: unlessZig("C backend transitive cap abort test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "transitive-cap-abort.ltir");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "stopped\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

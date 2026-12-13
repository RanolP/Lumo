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

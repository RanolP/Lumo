import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const executeFile = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const repository = resolve(root, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};

const run = async (target: "ts" | "c", file: string): Promise<{ stdout: string; stderr: string }> => 
  executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], {
    cwd: root,
    env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined },
  })
;

test("C backend matches TypeScript and releases every example value", async (t) => {
  if (!(await zigAvailable())) {
    t.skip("zig is unavailable through mise; skipping C backend integration test");
    return;
  }
  const examples = (await readdir(resolve(root, "examples"))).filter((file) => file.endsWith(".ltir") || file.endsWith(".lmir")).sort();
  for (const example of examples) {
    await t.test(example, async () => {
      const file = resolve(root, "examples", example);
      const typescript = await run("ts", file);
      const c = await run("c", file);
      assert.equal(c.stdout, typescript.stdout);
      assert.match(c.stderr, /^lumo: 0 live objects\n$/u);
    });
  }
});

test("abort through an intermediate function releases its live string", async (t) => {
  if (!(await zigAvailable())) {
    t.skip("zig is unavailable through mise; skipping C backend abort integration test");
    return;
  }
  const file = resolve(root, "test", "fixtures", "abort-intermediate.lmir");
  const c = await run("c", file);
  assert.equal(c.stdout, "");
  assert.match(c.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: the consumption re-check demanded every live name before an abort inside a with body.
// Lowering drops there only the names the body owns and leaves the rest to the with, so the lowered program failed its own check.
test("an abort inside a with body leaves the names outside it to the with", async (context) => {
  if (!(await zigAvailable())) {
    context.skip("zig is unavailable through mise; skipping C backend abort integration test");
    return;
  }
  const file = resolve(root, "test", "fixtures", "abort-in-inner-with-keeps-outer.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "aborted\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Regression: the perform dropped every live name on abort, including `held`, which the with catching it hands to the code after it.
test("an abort caught by a with in the same function keeps the names bound outside it", async (context) => {
  if (!(await zigAvailable())) {
    context.skip("zig is unavailable through mise; skipping C backend abort integration test");
    return;
  }
  const file = resolve(root, "test", "fixtures", "abort-caught-keeps-outer.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "aborted\nheld\n");
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

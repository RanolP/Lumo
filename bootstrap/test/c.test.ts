import { suite, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readdir } from "node:fs/promises";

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
  const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], {
    cwd: root,
    env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined },
  });
  return { stdout, stderr };
};

// The C backend tests compile through zig; without it they are skipped with the reason.
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

await suite("C backend matches TypeScript and releases every example value", { skip: unlessZig("C backend integration test") }, async () => {
  const files = await readdir(path.resolve(root, "examples"));
  const examples = files.filter((file) => file.endsWith(".ltir") || file.endsWith(".lmir")).toSorted();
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

await test("abort through an intermediate function releases its live string", { skip: unlessZig("C backend abort integration test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "abort-intermediate.lmir");
  const compiled = await run("c", file);
  assert.equal(compiled.stdout, "");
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

// Regression: keying capabilities by cap name alone sends a Raise[String] perform to the innermost Raise[Int] handler.
await test("Raise[String] and Raise[Int] in one function each reach their own handler on both targets", { skip: unlessZig("C backend cap instance test") }, async () => {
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

// Regression: a fn type parameter as a cap type argument, `Raise[E]`, was rejected, and its runtime slot would have been the unresolved `Raise[E]`.
const genericCaps: readonly (readonly [string, string])[] = [
  ["generic-cap-argument", "boom\n"],
  ["generic-cap-two-instantiations", "int handler\nfrom string\n"],
  ["generic-cap-specific-wins", "first\nint handler\na\nb\ndone\n"],
];
await Promise.all(genericCaps.map(async ([fixture, expected]) => { await test(`generic cap argument fixture ${fixture} runs the same on both targets`, { skip: unlessZig("C backend generic cap argument test") }, async () => {
    const file = path.resolve(root, "test", "fixtures", `${fixture}.ltir`);
    const [typescript, compiled] = [await run("ts", file), await run("c", file)];
    assert.equal(typescript.stdout, expected);
    assert.equal(compiled.stdout, expected);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  });
}));

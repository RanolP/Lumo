import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { execFile } from "node:child_process";
import { importEmitted } from "#src/target/emitted-module.ts";
import { promisify } from "node:util";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

// Memory is an implicit cap, performed only in core, so each check is a function appended to core that main calls.
const executeFile = promisify(execFile);
const core = await readCore();
const output = `${import.meta.dirname}/../out`;
const runtime = `${import.meta.dirname}/../runtime`;
const repository = `${import.meta.dirname}/../..`;

// The C tests compile through zig; without it they are skipped with the reason.
const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C Region tests";

// A program whose main prints ok when the core function `check`, which returns Bool, returns true, and bad otherwise.
const program = (check: string, extra: string): ReturnType<typeof toLtir> => toLtir(`import core
cap Console { fn print(s: String) }
fn main{Console}() = match core.${check}() { Bool.true => Console.print("ok"), Bool.false => Console.print("bad") }
`, "lumo", { moduleName: "demo", core: `${core}${extra}` });

const runJavaScript = async (check: string, extra: string): Promise<string> => {
  const code = emit(program(check, extra));
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  const printed: string[] = [];
  module?.main(() => ({ Console: { print: (_capabilities: unknown, text: string): [] => { printed.push(text); return []; } } }));
  return printed.join("\n");
};
// What a C program printed, and whether it failed.
interface Ran { readonly stdout: string; readonly stderr: string; readonly failed: boolean }
const outcome = (error: unknown): Ran => {
  if (!(error instanceof Error) || !("stderr" in error) || typeof error.stderr !== "string") { throw error; }
  return { stdout: "stdout" in error && typeof error.stdout === "string" ? error.stdout : "", stderr: error.stderr, failed: true };
};
// Compiles the program as run --target c does, with LUMO_CHECK, and runs it with LUMO_STATS.
const runC = async (check: string, extra: string): Promise<Ran> => {
  await mkdir(output, { recursive: true });
  const [source, binary] = [`${output}/memory-${check}.c`, `${output}/memory-${check}-c`];
  await writeFile(source, emitC(program(check, extra)));
  await executeFile("mise", ["-C", repository, "exec", "--", "zig", "cc", "-O1", "-g", "-DLUMO_CHECK", source, `${runtime}/lumo.c`, "-I", runtime, "-o", binary]);
  try {
    const { stdout, stderr } = await executeFile("env", ["LUMO_STATS=1", binary]);
    return { stdout, stderr, failed: false };
  } catch (error) {
    return outcome(error);
  }
};

// A Region of 3 bytes holds 1, 2, 3; claiming 3 more needs more than its capacity, so the bytes move to a new Region,
// After which copy writes the old Region's bytes again behind them.
const written = `fn written(): Bool = {
  let r = Memory.region(3);
  let start: usize = 0;
  Memory.claim(mut r, mut start, 0, 3);
  Memory.store(mut r, 0, 1);
  Memory.store(mut r, 1, 2);
  Memory.store(mut r, 2, 3);
  let from = r;
  Memory.claim(mut r, mut start, 3, 3);
  Memory.copy(mut r, 3, from, 0, 3);
  and(and(Memory.load(r, 0) == 1, Memory.load(r, 4) == 2), and(Memory.load(r, 5) == 3, start == 0))
}
`;
await test("Memory builds a Region, claims, stores and copies bytes, and loads them back on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("written", written), "ok");
  // Two Regions: the first, and the one its bytes moved to.
  assert.deepEqual(await runC("written", written), { stdout: "ok\n", stderr: "lumo: 0 live objects\nlumo: 2 allocations\n", failed: false });
});

// Other ends where r's two bytes do, so it claims the Region's end in place; r's claim then no longer ends at the
// Claimed end and copies its two bytes, so neither slice sees the byte the other wrote at index 2.
const shared = `fn shared(): Bool = {
  let r = Memory.region(8);
  let start: usize = 0;
  Memory.claim(mut r, mut start, 0, 2);
  Memory.store(mut r, 0, 10);
  Memory.store(mut r, 1, 11);
  let other = r;
  let other_start: usize = 0;
  Memory.claim(mut other, mut other_start, 2, 1);
  Memory.store(mut other, 2, 12);
  Memory.claim(mut r, mut start, 2, 1);
  Memory.store(mut r, 2, 20);
  and(and(Memory.load(other, 2) == 12, Memory.load(r, 2) == 20), and(Memory.load(r, 1) == 11, Memory.load(other, 1) == 11))
}
`;
await test("claiming a Region whose claimed end another slice holds copies, leaving that slice's bytes intact, on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("shared", shared), "ok");
  assert.deepEqual(await runC("shared", shared), { stdout: "ok\n", stderr: "lumo: 0 live objects\nlumo: 2 allocations\n", failed: false });
});

// Claiming at the claimed end of a Region with room left grows it in place; the static empty Region allocates nothing.
const grown = `fn grown(): Bool = {
  let r = Memory.region(4);
  let start: usize = 0;
  Memory.claim(mut r, mut start, 0, 2);
  Memory.store(mut r, 1, 5);
  Memory.claim(mut r, mut start, 2, 2);
  Memory.store(mut r, 3, 7);
  Memory.copy(mut r, 2, Memory.empty(), 0, 0);
  and(Memory.load(r, 1) == 5, Memory.load(r, 3) == 7)
}
`;
await test("claiming at a Region's claimed end grows it in place without a new Region on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("grown", grown), "ok");
  assert.deepEqual(await runC("grown", grown), { stdout: "ok\n", stderr: "lumo: 0 live objects\nlumo: 1 allocations\n", failed: false });
});

// Core checks bounds before it loads, so a load past the claimed end is a broken precondition: JS throws, C traps.
const outside = "fn outside(): Bool = { let r = Memory.region(4); Memory.load(r, 0) == 0 }\n";
await test("loading past a Region's claimed end throws on JS and traps on C", { skip: skipC }, async () => {
  await assert.rejects(runJavaScript("outside", outside), /lumo: region index out of range/u);
  const { stderr, failed } = await runC("outside", outside);
  assert.match(stderr, /^lumo: region index out of range\n$/u);
  assert.ok(failed);
});

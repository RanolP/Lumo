import { allocations, varied } from "./allocations.ts";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { executeFile } from "./reported.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

// Layout is an implicit cap, performed only in core, so each check is a function appended to core that main calls. They
// Lay out bytes, as Bytes does: a Region does not carry its T, so stores write u8 literals and loads go through load8.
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

// A program whose main exits with 0 when the core function `check`, which returns Bool, returns true, and 1 otherwise.
const load8 = "fn load8(r: Region, at: usize): u8 = Layout.load(r, at)\n";
const program = (check: string, extra: string): ReturnType<typeof toLtir> => toLtir(`import core
fn main(): i32 = match core.${check}() { Bool.true => 0, Bool.false => 1 }
`, "lumo", { moduleName: "demo", core: `${core}${load8}${extra}` });

const runJavaScript = async (check: string, extra: string): Promise<string> => {
  const code = emit(program(check, extra), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return String(module?.main(() => ({})));
};
// What a C program wrote, and whether it exited with a code other than 0.
interface Ran { readonly stdout: string; readonly stderr: string; readonly failed: boolean }
const outcome = (error: unknown): Ran => {
  if (!(error instanceof Error) || !("stderr" in error) || typeof error.stderr !== "string") { throw error; }
  return { stdout: "stdout" in error && typeof error.stdout === "string" ? error.stdout : "", stderr: error.stderr, failed: true };
};
// Compiles the program as run --target c does, with LUMO_CHECK, and runs it with LUMO_STATS.
const runC = async (check: string, extra: string): Promise<Ran> => {
  await mkdir(output, { recursive: true });
  const [source, binary] = [`${output}/memory-${check}.c`, `${output}/memory-${check}-c`];
  await writeFile(source, emitC(program(check, extra), { root: "demo" }));
  await executeFile("mise", ["-C", repository, "exec", "--", "zig", "cc", "-O1", "-g", "-DLUMO_CHECK", source, `${runtime}/lumo.c`, "-I", runtime, "-o", binary]);
  try {
    const { stdout, stderr } = await executeFile("env", ["LUMO_STATS=1", binary]);
    return { stdout, stderr, failed: false };
  } catch (error) {
    return outcome(error);
  }
};

// The allocations of a C run of check that passed; a test compares two checks, so whatever the program allocates
// Around them cancels out.
const allocated = async (check: string, extra: string): Promise<number> => {
  const { stdout, stderr, failed } = await runC(check, extra);
  assert.deepEqual({ stdout, failed }, { stdout: "", failed: false });
  return allocations(stderr);
};

// A Region of 3 bytes holds 1, 2, 3; claiming 3 more needs more than its capacity, so the bytes move to a new Region,
// After which copy writes the old Region's bytes again behind them.
const written = `fn written(): Bool = {
  let r = Layout.region(3, byte_layout());
  let start: usize = 0;
  Layout.claim(mut r, mut start, 0, 3, byte_layout());
  Layout.store(mut r, 0, 1u8);
  Layout.store(mut r, 1, 2u8);
  Layout.store(mut r, 2, 3u8);
  let from = r;
  Layout.claim(mut r, mut start, 3, 3, byte_layout());
  Layout.copy(mut r, 3, from, 0, 3, byte_layout());
  and(and(load8(r, 0) == 1, load8(r, 4) == 2), and(load8(r, 5) == 3, start == 0))
}
`;
await test("Layout[u8] builds a Region, claims, stores and copies bytes, and loads them back on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("written", written), "0");
  // The second claim moves the bytes to a new Region: without it and the copy behind it, one Region fewer.
  const unmoved = varied(written, [
    ["fn written()", "fn unmoved()"],
    ["  let from = r;\n  Layout.claim(mut r, mut start, 3, 3, byte_layout());\n  Layout.copy(mut r, 3, from, 0, 3, byte_layout());\n", ""],
    ["and(and(load8(r, 0) == 1, load8(r, 4) == 2), and(load8(r, 5) == 3, start == 0))", "and(and(load8(r, 0) == 1, load8(r, 2) == 3), start == 0)"],
  ]);
  assert.equal(await allocated("written", written) - await allocated("unmoved", unmoved), 1);
});

// Other ends where r's two bytes do, so it claims the Region's end in place; r's claim then no longer ends at the
// Claimed end and copies its two bytes, so neither slice sees the byte the other wrote at index 2.
const shared = `fn shared(): Bool = {
  let r = Layout.region(8, byte_layout());
  let start: usize = 0;
  Layout.claim(mut r, mut start, 0, 2, byte_layout());
  Layout.store(mut r, 0, 10u8);
  Layout.store(mut r, 1, 11u8);
  let other = r;
  let other_start: usize = 0;
  Layout.claim(mut other, mut other_start, 2, 1, byte_layout());
  Layout.store(mut other, 2, 12u8);
  Layout.claim(mut r, mut start, 2, 1, byte_layout());
  Layout.store(mut r, 2, 20u8);
  and(and(load8(other, 2) == 12, load8(r, 2) == 20), and(load8(r, 1) == 11, load8(other, 1) == 11))
}
`;
await test("claiming a Region whose claimed end another slice holds copies, leaving that slice's bytes intact, on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("shared", shared), "0");
  // R's claim is what copies: without it, one Region fewer.
  const unclaimed = varied(shared, [
    ["fn shared()", "fn unclaimed()"],
    ["  Layout.claim(mut r, mut start, 2, 1, byte_layout());\n  Layout.store(mut r, 2, 20u8);\n", ""],
    ["and(and(load8(other, 2) == 12, load8(r, 2) == 20), and(load8(r, 1) == 11, load8(other, 1) == 11))", "and(load8(other, 2) == 12, and(load8(r, 1) == 11, load8(other, 1) == 11))"],
  ]);
  assert.equal(await allocated("shared", shared) - await allocated("unclaimed", unclaimed), 1);
});

// Claiming at the claimed end of a Region with room left grows it in place; the static empty Region allocates nothing.
const grown = `fn grown(): Bool = {
  let r = Layout.region(4, byte_layout());
  let start: usize = 0;
  Layout.claim(mut r, mut start, 0, 2, byte_layout());
  Layout.store(mut r, 1, 5u8);
  Layout.claim(mut r, mut start, 2, 2, byte_layout());
  Layout.store(mut r, 3, 7u8);
  Layout.copy(mut r, 2, Layout.empty(byte_layout()), 0, 0, byte_layout());
  and(load8(r, 1) == 5, load8(r, 3) == 7)
}
`;
await test("claiming at a Region's claimed end grows it in place without a new Region on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("grown", grown), "0");
  // The second claim grows r in place: without it, no Region fewer.
  const ungrown = varied(grown, [
    ["fn grown()", "fn ungrown()"],
    ["  Layout.claim(mut r, mut start, 2, 2, byte_layout());\n  Layout.store(mut r, 3, 7u8);\n", ""],
    ["and(load8(r, 1) == 5, load8(r, 3) == 7)", "load8(r, 1) == 5"],
  ]);
  assert.equal(await allocated("grown", grown) - await allocated("ungrown", ungrown), 0);
});

// Core checks bounds before it loads, so a load past the claimed end is a broken precondition: JS throws, C traps.
const outside = "fn outside(): Bool = { let r = Layout.region(4, byte_layout()); load8(r, 0) == 0 }\n";
await test("loading past a Region's claimed end throws on JS and traps on C", { skip: skipC }, async () => {
  await assert.rejects(runJavaScript("outside", outside), /lumo: region index out of range/u);
  const { stderr, failed } = await runC("outside", outside);
  assert.match(stderr, /^lumo: region index out of range\n$/u);
  assert.ok(failed);
});

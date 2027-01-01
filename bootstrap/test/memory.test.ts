import { allocations, varied } from "./allocations.ts";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { executeFile } from "./reported.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

// ByteArray is an implicit cap, performed only in core, so each check is a function appended to core that main calls.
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
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C ByteArray tests";

// A program whose main exits with 0 when the core function `check`, which returns Bool, returns true, and 1 otherwise.
const load8 = "fn load8(b: Bytes, at: usize): u8 = ByteArray.load(b, at)\n";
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

// A Bytes with room for 3 holds 1, 2, 3; appending 3 more needs more than its room, so the bytes move, after which the old
// Ones are written again behind them.
const written = `fn written(): Bool = {
  let mut b = ByteArray.with_room(3);
  ByteArray.push(mut b, 1u8);
  ByteArray.push(mut b, 2u8);
  ByteArray.push(mut b, 3u8);
  let from = b;
  ByteArray.append(mut b, from);
  load8(b, 0) == 1 && load8(b, 4) == 2 && load8(b, 5) == 3 && ByteArray.len(from) == 3
}
`;
await test("ByteArray makes room, pushes and appends bytes, and loads them back on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("written", written), "0");
  // Without the append, one allocation fewer.
  const unmoved = varied(written, [
    ["fn written()", "fn unmoved()"],
    ["  ByteArray.append(mut b, from);\n", ""],
    ["load8(b, 0) == 1 && load8(b, 4) == 2 && load8(b, 5) == 3", "load8(b, 0) == 1 && load8(b, 2) == 3"],
  ]);
  assert.equal(await allocated("written", written) - await allocated("unmoved", unmoved), 1);
});

// Other ends where b's two bytes do, so it takes the next byte in place; b's push then finds that byte taken and copies.
const shared = `fn shared(): Bool = {
  let mut b = ByteArray.with_room(8);
  ByteArray.push(mut b, 10u8);
  ByteArray.push(mut b, 11u8);
  let mut other = b;
  ByteArray.push(mut other, 12u8);
  ByteArray.push(mut b, 20u8);
  load8(other, 2) == 12 && load8(b, 2) == 20 && load8(b, 1) == 11 && load8(other, 1) == 11
}
`;
await test("pushing to a Bytes whose next byte another one took copies, leaving that one's bytes intact, on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("shared", shared), "0");
  const unpushed = varied(shared, [
    ["fn shared()", "fn unpushed()"],
    ["  ByteArray.push(mut b, 20u8);\n", ""],
    [" && load8(b, 2) == 20", ""],
  ]);
  assert.equal(await allocated("shared", shared) - await allocated("unpushed", unpushed), 1);
});

// A Bytes with room grows in place, and appending the empty Bytes allocates nothing.
const grown = `fn grown(): Bool = {
  let mut b = ByteArray.with_room(4);
  ByteArray.push(mut b, 5u8);
  ByteArray.push(mut b, 7u8);
  ByteArray.append(mut b, ByteArray.empty());
  load8(b, 0) == 5 && load8(b, 1) == 7
}
`;
await test("a Bytes with room grows in place on both targets", { skip: skipC }, async () => {
  assert.equal(await runJavaScript("grown", grown), "0");
  const ungrown = varied(grown, [
    ["fn grown()", "fn ungrown()"],
    ["  ByteArray.push(mut b, 7u8);\n", ""],
    [" && load8(b, 1) == 7", ""],
  ]);
  assert.equal(await allocated("grown", grown) - await allocated("ungrown", ungrown), 0);
});

// Core checks bounds before it loads, so a load past the end is a broken precondition, on which JS throws and C traps.
const outside = "fn outside(): Bool = { let b = ByteArray.with_room(4); load8(b, 0) == 0 }\n";
await test("loading past a Bytes's end throws on JS and traps on C", { skip: skipC }, async () => {
  await assert.rejects(runJavaScript("outside", outside), /lumo: index out of range/u);
  const { stderr, failed } = await runC("outside", outside);
  assert.match(stderr, /^lumo: index out of range\n$/u);
  assert.ok(failed);
});

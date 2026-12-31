import { mkdtemp, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const executeFile = promisify(execFile);
const tagged = (type: string, tag: string): void => { toLtir(`fn n(): return ${type} := return \`${tag}\``, "ltir"); };

await test("a float type's tags are its finite values, each spelled one way", () => {
  for (const tag of ["0.0", "-0.0", "1.0", "0.5", "0.10000000149011612", "1.401298464324817e-45", "3.4028234663852886e38", "-16777216.0"]) {
    for (const type of ["f32", "f64"]) { assert.doesNotThrow(() => { tagged(type, tag); }, `${type} ${tag}`); }
  }
  // Values of f64 alone.
  for (const tag of ["0.1", "16777217.0", "5e-324", "1.7976931348623157e308"]) {
    assert.doesNotThrow(() => { tagged("f64", tag); }, tag);
    assert.throws(() => { tagged("f32", tag); }, /type mismatch/u, tag);
  }
  // Other spellings of a value, and what no literal writes.
  for (const tag of ["1", "0.50", ".5", "5.", "+0.5", "1e0", "1E16", "0.1000000000000000055511151231257827", "inf", "NaN", "1e400", " 1.0", "0x1p3"]) {
    assert.throws(() => { tagged("f64", tag); }, /type mismatch/u, tag);
  }
});

await test("f32 and f64 are no subtypes of each other or of integers", () => {
  for (const [from, to] of [["f32", "f64"], ["f64", "f32"], ["i32", "f64"], ["f64", "i32"], ["f64", "String"]]) {
    assert.throws(() => toLtir(`fn n(x: ${from}): return ${to} := return x`, "ltir"), /type mismatch/u);
  }
});

await test("an emitted float program type-checks as strict TypeScript", async () => {
  const source = `fn half(x: f32): f32 = x / 2
fn main(): String = {
  let total: f64 = f64.from(half(0.1)) + f64.from_nearest(3i64);
  let count = match { with Raise[TryFromFloatError] = Option.capture(); i64.try_from(total.floor()) } { Option.some(n) => n, Option.none => 0 };
  total.to_string() + " " + count.to_string() + " " + f32.from_bits(1).to_bits().to_string()
}
`;
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-float-types-"));
  try {
    const program = toLtir(source, "lumo", { core: await readCore() });
    await writeFile(path.join(directory, "floats.ts"), emitArtifacts(program, { mode: "ts" }).module);
    const tsc = path.resolve(import.meta.dirname, "..", "node_modules", ".bin", "tsc");
    await executeFile(tsc, ["--noEmit", "--strict", "--erasableSyntaxOnly", "--target", "es2024", "--module", "nodenext", "./floats.ts"], { cwd: directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

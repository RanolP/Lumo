import { suite, test } from "node:test";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readCore } from "#src/core-files.ts";
import { reported } from "./reported.ts";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const root = path.resolve(import.meta.dirname, "..");
const fixture = (name: string, extension: string): string => path.resolve(root, "test", "fixtures", `${name}.${extension}`);

const compile = (source: string): string => emit(toLtir(source, "lumo", { core, moduleName: "literals" }), { root: "literals" });

// The C tests compile through zig, as test/c.test.ts's do; without it they are skipped with the reason.
const executeFile = promisify(execFile);
const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

const printed = async (target: "ts" | "c", file: string): Promise<string> => {
  const ran = await reported(target, file, target === "c" ? { LUMO_CHECK: "1" } : {});
  return ran.stdout;
};

const lumoOutput = "111912\n123\n1342\n123\n1118\n1260\n1239\n83\n12345\n";
const ltirOutput = "zero\nminus\nother\nleft\nneither\n";

await suite("integer patterns", async () => {
  await test("Lumo: integer patterns select their arms on TS", async () => {
    assert.equal(await printed("ts", fixture("literal-patterns", "lumo")), lumoOutput);
  });

  await test("Lumo: integer patterns select their arms on C", { skip: unlessZig("C integer pattern test") }, async () => {
    assert.equal(await printed("c", fixture("literal-patterns", "lumo")), lumoOutput);
  });

  await test("LTIR: integer cases, one inside a tuple, run on TS", async () => {
    assert.equal(await printed("ts", fixture("literal-cases", "ltir")), ltirOutput);
  });

  await test("LTIR: integer cases, one inside a tuple, run on C", { skip: unlessZig("C integer case test") }, async () => {
    assert.equal(await printed("c", fixture("literal-cases", "ltir")), ltirOutput);
  });
});

await suite("integer patterns rejected", async () => {
  await test("Lumo: integers never cover their type, even every value of it", () => {
    assert.throws(() => compile("fn f(n: u1): i32 = match n { 0 => 1, 1 => 2 }\nfn main(): i32 = f(0u1)"), /non-exhaustive match; missing case: _/u);
  });

  await test("Lumo: an integer pattern fits its subject's type", () => {
    assert.throws(() => compile("fn f(n: u8): i32 = match n { 256 => 1, _ => 2 }\nfn main(): i32 = f(0u8)"), /256 does not fit u8/u);
    assert.throws(() => compile("fn f(n: u8): i32 = match n { -1 => 1, _ => 2 }\nfn main(): i32 = f(0u8)"), /-1 does not fit u8/u);
  });

  await test("Lumo: an integer pattern's suffix is its subject's type", () => {
    assert.throws(() => compile("fn f(n: i64): i32 = match n { 1u8 => 1, _ => 2 }\nfn main(): i32 = f(0)"), /type mismatch/u);
  });

  await test("Lumo: an integer pattern takes an integer", () => {
    assert.throws(() => compile("fn f(n: String): i32 = match n { 1 => 1, _ => 2 }\nfn main(): i32 = f(\"a\")"), /integer pattern requires an integer, got String/u);
  });

  await test("Lumo: a real literal is no pattern", () => {
    assert.throws(() => compile("fn f(n: i64): i32 = match n { 1.5 => 1, _ => 2 }\nfn main(): i32 = f(0)"), /expected an integer pattern/u);
  });

  await test("Lumo: a let takes no integer pattern", () => {
    assert.throws(() => compile("fn main(): i32 = { let 0 = 1; 2 }"), /integer pattern is not allowed in let/u);
  });

  await test("LTIR: an integer case needs a capture beside it", () => {
    assert.throws(() => toLtir("fn f (n: i64): return i64 := n match { case `0` => return `1`, }\nfn main (): return i64 := f(`0`)", "ltir", { core }), /non-exhaustive match/u);
  });

  await test("LTIR: an integer case is a value of the type", () => {
    assert.throws(() => toLtir("fn f (n: u1): return u1 := n match { case `2` => return `1`, case rest => return rest, }\nfn main (): return u1 := f(`0`)", "ltir", { core }), /pattern cannot match the scrutinee type/u);
  });
});

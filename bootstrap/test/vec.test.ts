import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const targets = await zigAvailable() ? ["ts", "c"] : ["ts"];
const run = async (target: string, file: string): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const result = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
  return result;
};

await test(`examples/vec.lumo reads, shares, repeats and nests Vecs built by element literals on ${targets.join(" and ")}`, async () => {
  const file = path.resolve(root, "examples", "vec.lumo");
  const expected = ["v 10 11 12 13 14 15 16", "v 1 2 3 /v 1 9 3 4", "v 7 7 7", "0", "3 missing", "3", "5 -1"].map((line) => `${line}\n`).join("");
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await run(target, file);
    assert.equal(stdout, expected, target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
});

await test(`v[i] at len traps on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "vec-trap.lumo");
  await writeFile(file, "import core\ncap Console { fn print(s: String) }\nfn main{Console}() = { let v = Vec[i64]#{1, 2}; Console.print(v[2].to_string()) }\n");
  await Promise.all(targets.map(async (target) => {
    await assert.rejects(run(target, file), (error: unknown) => error instanceof Error && error.message.includes("lumo: trap"), target);
  }));
});

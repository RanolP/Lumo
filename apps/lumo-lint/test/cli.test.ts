import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { text } from "node:stream/consumers";

const cli = decodeURIComponent(new URL("../src/cli.ts", import.meta.url).pathname);
const failure = 1;
interface Ran { readonly code: number; readonly stdout: string }

// Runs the CLI in directory and gives its exit code and output.
const lumoLint = async (directory: string, args: readonly string[]): Promise<Ran> => {
  const child = spawn(process.execPath, [cli, ...args], { cwd: directory, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, LUMO_CACHE: path.join(directory, ".cache") } });
  const [stdout, exited]: readonly [string, unknown] = await Promise.all([text(child.stdout), once(child, "exit")]);
  const code: unknown = Array.isArray(exited) ? exited.at(0) : undefined;
  return { code: typeof code === "number" ? code : -1, stdout };
};

// The exit code of the CLI run in directory.
const exitOf = async (directory: string, args: readonly string[]): Promise<number> => {
  const { code } = await lumoLint(directory, args);
  return code;
};

const unformatted = "fn main(): i32 = {\n    let BadName = 1;\n    BadName\n}\n";
const formatted = "fn main(): i32 = {\n  let BadName = 1;\n  BadName\n}\n";

await test("check reports a finding and fmt rewrites the file", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-lint-"));
  try {
    const file = path.join(directory, "a.lumo");
    await writeFile(file, unformatted);
    const { code, stdout } = await lumoLint(directory, ["check", "a.lumo"]);
    assert.deepEqual([code, /^a\.lumo:2:9: warning \(naming\)/mu.test(stdout)], [failure, true]);
    assert.equal(await exitOf(directory, ["fmt", "--check", "a.lumo"]), failure);
    assert.equal(await exitOf(directory, ["fmt", "a.lumo"]), 0);
    assert.equal(await readFile(file, "utf8"), formatted);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

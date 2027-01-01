import { compiledCommand, lumo } from "./lumo.ts";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { text } from "node:stream/consumers";

// Runs one Lumo program on both targets, as a shell would run it.
const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
type Target = "ts" | "c";

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C streams";
const onBoth = async (name: string, body: (target: Target) => Promise<void>): Promise<void> => {
  await test(`${name} on JavaScript`, async () => { await body("ts"); });
  await test(`${name} on C`, { skip: skipC }, async () => { await body("c"); });
};
const checked = { ...process.env, LUMO_CHECK: "1" };

const written = async (name: string, source: string): Promise<{ readonly directory: string; readonly file: string }> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-io-"));
  const file = path.join(directory, `${name}.lumo`);
  await writeFile(file, source);
  return { directory, file };
};

// The command that runs a program, after which its arguments follow: the C binary itself, or lumo run.
interface Program { readonly directory: string; readonly command: readonly string[] }
const commandOf = async (target: Target, name: string, source: string): Promise<Program> => {
  // Both targets compile the same module, so the second keeps the first's compile.
  const { directory, file } = await written(name, source);
  if (target === "ts") {
    const { command } = await compiledCommand(["run", file]);
    return { directory, command };
  }
  await lumo(["run", "--target", "c", file], checked).catch((error: unknown) => { if (!(error instanceof Error && "code" in error && typeof error.code === "number")) { throw error; } });
  return { directory, command: [path.resolve(root, "out", `${name}-c`)] };
};
// What a shell script gives, whose "$@" is the program.
interface Ran { readonly stdout: string; readonly stderr: string; readonly code: number | null }
const shell = async ({ directory, command }: Program, script: string): Promise<Ran> => {
  const child = spawn("bash", ["-c", script, "bash", ...command], { cwd: directory, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  if (child.exitCode === null) { await once(child, "exit"); }
  return { stdout, stderr, code: child.exitCode };
};

export { type Program, type Ran, type Target, checked, commandOf, executeFile, onBoth, shell, skipC, written };

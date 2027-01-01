import { mkdir, rm, writeFile } from "node:fs/promises";
import { readInvocation, validate } from "#src/invocation.ts";
import type { Program } from "#src/run.ts";
import type { Request } from "#src/invocation.ts";
import { compiled } from "#src/compiled.ts";
import { emittedProgram } from "#src/commands.ts";
import { execFile } from "node:child_process";
import { outputDirectory } from "#src/run-c.ts";
import path from "node:path";
import { promisify } from "node:util";
import { queries } from "./linking.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const start = path.resolve(import.meta.dirname, "start.ts");

// The program, or the failure the command line's process would end with.
const emitted = async (request: Request, words: readonly string[]): Promise<Program> => {
  try {
    return emittedProgram(await compiled(request, queries), request);
  } catch (error) {
    const stderr = `${error instanceof Error ? error.message : String(error)}\n`;
    throw Object.assign(new Error(`Command failed: lumo ${words.join(" ")}\n${stderr}`, { cause: error }), { code: 1, stdout: "", stderr });
  }
};

let programs = 0;

/**
 * Compiles what `node src/cli.ts` would for a run or test command, but in this process. A command line reads, checks and
 * optimizes core and std before it comes to the program, most of a test's time; here the compiler's queries, whose keys
 * hold every input they read, do it once for all programs, those a test compiles itself among them, through the handler
 * both use (linking.ts).
 * @param {readonly string[]} words The words after `node src/cli.ts`.
 * @returns {Promise<{ readonly command: readonly string[]; readonly file: string }>} The command that runs the program in a
 * process of its own (start.ts), after which more of its arguments may follow, and the file that holds the emitted code. It
 * rejects as execFile does when the program does not compile.
 */
const compiledCommand = async (words: readonly string[]): Promise<{ readonly command: readonly [string, ...string[]]; readonly file: string }> => {
  const request = validate(readInvocation(["node", "src/cli.ts", ...words]));
  const program = await emitted(request, words);
  await mkdir(outputDirectory, { recursive: true });
  programs += 1;
  const file = path.resolve(outputDirectory, `${process.pid}-${programs}.emitted`);
  await writeFile(file, program.emitted);
  return { command: [process.execPath, start, "--", request.target, path.resolve(request.file), program.ending, file, ...program.given], file };
};

/**
 * Compiles a program in this process (compiledCommand) and runs it as `node src/cli.ts` does.
 * @param {readonly string[]} words The words after `node src/cli.ts`.
 * @param {NodeJS.ProcessEnv} env The program's environment.
 * @returns {Promise<{ readonly stdout: string; readonly stderr: string }>} What the program wrote; it rejects as execFile
 * does when the program does not compile or its exit code is not 0.
 */
const lumo = async (words: readonly string[], env: Readonly<NodeJS.ProcessEnv> = process.env): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const { command: [node, ...given], file } = await compiledCommand(words);
  try {
    return await executeFile(node, given, { cwd: root, env });
  } finally {
    await rm(file);
  }
};

export { compiledCommand, lumo };

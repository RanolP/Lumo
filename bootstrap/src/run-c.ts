import { execFile, spawn } from "node:child_process";
import { constants } from "node:os";
import { exactCommand } from "#runtime/exact-words.ts";
import path from "node:path";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";

// Compiles an emitted C program with the runtime and runs it under limits (lumo run --target c).

const executeFile = promisify(execFile);
const outputDirectory = path.resolve(import.meta.dirname, "..", "out");
const runtimeDirectory = path.resolve(import.meta.dirname, "..", "runtime");

const outputFile = (file: string, suffix: string): string => path.resolve(outputDirectory, `${path.basename(file, path.extname(file))}${suffix}`);

// LUMO_ASAN builds the program with AddressSanitizer. Zig ships no runtime for it, so LUMO_ASAN_CC (clang by default) compiles.
// A use after free or a double free in the emitted code or the runtime then ends the run with ASan's report.
const asan = process.env.LUMO_ASAN !== undefined;
const asanCompiler = process.env.LUMO_ASAN_CC ?? "clang";
// Leaks are LUMO_CHECK's to count, and lumo.c keeps its interned witnesses for the whole run.
// A failed allocation is the program's AllocError to handle, as with malloc. ASAN_OPTIONS the caller sets replaces these.
const asanOptions = "detect_leaks=0:allocator_may_return_null=1";

const compileC = async (sourceFile: string, binaryFile: string): Promise<void> => {
  const checkFlag = process.env.LUMO_CHECK === undefined ? [] : ["-DLUMO_CHECK"];
  const [command, ...compiler] = asan ? [asanCompiler, "-fsanitize=address", "-fno-omit-frame-pointer"] : ["mise", "-C", path.resolve(import.meta.dirname, "..", ".."), "exec", "--", "zig", "cc"];
  await executeFile(command, [...compiler, "-O1", "-g", "-ffp-contract=off", ...checkFlag, sourceFile, path.resolve(runtimeDirectory, "lumo.c"), "-I", runtimeDirectory, "-lm", "-o", binaryFile], {
    env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: path.resolve(outputDirectory, ".zig-cache") },
  });
};

// A compiled program that allocates without end once grew to 29.6 GB and OOM-killed the whole machine.
// The address-space cap makes its allocation fail (lumo.c aborts on a failed malloc) and the time limit stops a program that never
// Ends. It counts the program's own time, not the wait for its input. ASan reserves terabytes of address space for its shadow
// Memory at start, so under LUMO_ASAN only the time limit applies.
const memoryLimitGiB = 2;
const bytesPerGiB = 1_073_741_824;
const timeLimitSeconds = 60;

// The command that runs the binary under the limits, and its environment.
const limited = (binaryFile: string, given: readonly string[]): { readonly command: readonly [string, readonly string[]]; readonly env: NodeJS.ProcessEnv } => ({
  command: exactCommand(["prlimit", `--cpu=${timeLimitSeconds}`, ...asan ? [] : [`--as=${memoryLimitGiB * bytesPerGiB}`], "--", binaryFile], given),
  env: asan ? { ...process.env, ASAN_OPTIONS: process.env.ASAN_OPTIONS ?? asanOptions } : process.env,
});

// The exit code a shell gives a program that a signal ended.
const signalCodes = 128;
const stoppedBy = (binaryFile: string, signal: NodeJS.Signals): number => {
  // A reader that has all it wants closes the pipe, as `| head` does; that is no failure to tell of.
  if (signal !== "SIGPIPE") { process.stderr.write(`${binaryFile} was stopped by ${signal} (limits: ${asan ? "" : `${memoryLimitGiB} GiB address space, `}${timeLimitSeconds} s of processor time)\n`); }
  return signalCodes + constants.signals[signal];
};

// Runs the binary on this process's own streams, so it reads its input and writes its output as it goes, and gives its exit code.
const executeLimited = async (binaryFile: string, given: readonly string[]): Promise<number> => {
  const { command: [command, args], env } = limited(binaryFile, given);
  const { promise, resolve, reject } = Promise.withResolvers<readonly [number | null, NodeJS.Signals | null]>();
  const child = spawn(command, args, { env, stdio: "inherit" });
  child.on("error", reject);
  child.on("exit", (code, signal) => { resolve([code, signal]); });
  const [exited, stopped] = await promise;
  return stopped === null ? exited ?? 1 : stoppedBy(binaryFile, stopped);
};

// Compiles the emitted C program and runs it; its exit code becomes this process's.
const runC = async (file: string, emitted: string, given: readonly string[]): Promise<void> => {
  const sourceFile = outputFile(file, ".c");
  const binaryFile = outputFile(file, "-c");
  await writeFile(sourceFile, emitted);
  await compileC(sourceFile, binaryFile);
  process.exitCode = await executeLimited(binaryFile, given);
};

export { outputDirectory, outputFile, runC };

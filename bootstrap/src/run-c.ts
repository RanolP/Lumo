import { access, readFile, rename, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { constants } from "node:os";
import { createHash } from "node:crypto";
import { exactCommand } from "#runtime/exact-words.ts";
import path from "node:path";
import { promisify } from "node:util";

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

type Command = readonly [string, ...string[]];
const compilerCommand = (): Command => asan ? [asanCompiler, "-fsanitize=address", "-fno-omit-frame-pointer"] : ["mise", "-C", path.resolve(import.meta.dirname, "..", ".."), "exec", "--", "zig", "cc"];
const compilerEnvironment = (): NodeJS.ProcessEnv => ({ ...process.env, ZIG_GLOBAL_CACHE_DIR: path.resolve(outputDirectory, ".zig-cache") });
// The program's environment says whether it counts what it holds (LUMO_CHECK).
const compileFlags = (environment: Readonly<NodeJS.ProcessEnv>): readonly string[] => ["-O1", "-g", "-ffp-contract=off", ...environment.LUMO_CHECK === undefined ? [] : ["-DLUMO_CHECK"]];
const present = async (file: string): Promise<boolean> => {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
};

// The runtime compiles once into an object named by its source, its compiler and its flags, which every program links:
// It is most of a small program's compile. The object is written aside and renamed, so processes that compile it at once
// Each see a whole file.
const digestLength = 16;
const compiledRuntime = async ([compiler, ...given]: Command, flags: readonly string[]): Promise<string> => {
  const sources = await Promise.all(["lumo.c", "lumo.h"].map(async (name) => {
    const bytes = await readFile(path.resolve(runtimeDirectory, name));
    return bytes;
  }));
  const digest = createHash("sha256").update(JSON.stringify([compiler, given, flags])).update(Buffer.concat(sources)).digest("hex").slice(0, digestLength);
  const object = path.resolve(outputDirectory, `lumo-runtime-${digest}.o`);
  if (await present(object)) { return object; }
  const written = `${object}.${process.pid}`;
  await executeFile(compiler, [...given, ...flags, "-c", path.resolve(runtimeDirectory, "lumo.c"), "-I", runtimeDirectory, "-o", written], { env: compilerEnvironment() });
  await rename(written, object);
  return object;
};
const runtimeObjects = new Map<string, Promise<string>>();
const runtimeObject = async (command: Command, flags: readonly string[]): Promise<string> => {
  const id = JSON.stringify([command, flags]);
  const known = runtimeObjects.get(id) ?? compiledRuntime(command, flags);
  runtimeObjects.set(id, known);
  const object = await known;
  return object;
};

const compileC = async (sourceFile: string, binaryFile: string, environment: Readonly<NodeJS.ProcessEnv>): Promise<void> => {
  const [compiler, ...given] = compilerCommand();
  const flags = compileFlags(environment);
  const runtime = await runtimeObject([compiler, ...given], flags);
  await executeFile(compiler, [...given, ...flags, sourceFile, runtime, "-I", runtimeDirectory, "-lm", "-o", binaryFile], { env: compilerEnvironment() });
};

// A compiled program that allocates without end once grew to 29.6 GB and OOM-killed the whole machine.
// The address-space cap makes its allocation fail (lumo.c aborts on a failed malloc) and the time limit stops a program that never
// Ends. It counts the program's own time, not the wait for its input. ASan reserves terabytes of address space for its shadow
// Memory at start, so under LUMO_ASAN only the time limit applies.
const memoryLimitGiB = 2;
const bytesPerGiB = 1_073_741_824;
const timeLimitSeconds = 60;

// The command that runs the binary under the limits, before the program's arguments. Under LUMO_ASAN it sets ASan's
// Options itself, so whoever runs it runs it the same.
const limited = (binaryFile: string): readonly [string, ...string[]] => {
  const limits = [`--cpu=${timeLimitSeconds}`, ...asan ? [] : [`--as=${memoryLimitGiB * bytesPerGiB}`], "--", binaryFile];
  return asan ? ["env", `ASAN_OPTIONS=${process.env.ASAN_OPTIONS ?? asanOptions}`, "prlimit", ...limits] : ["prlimit", ...limits];
};

// The exit code a shell gives a program that a signal ended.
const signalCodes = 128;
const stoppedBy = (binaryFile: string, signal: NodeJS.Signals): number => {
  // A reader that has all it wants closes the pipe, as `| head` does; that is no failure to tell of.
  if (signal !== "SIGPIPE") { process.stderr.write(`${binaryFile} was stopped by ${signal} (limits: ${asan ? "" : `${memoryLimitGiB} GiB address space, `}${timeLimitSeconds} s of processor time)\n`); }
  return signalCodes + constants.signals[signal];
};

// Runs the binary on this process's own streams, so it reads its input and writes its output as it goes, and gives its exit code.
const executeLimited = async (binaryFile: string, given: readonly string[]): Promise<number> => {
  // The arguments are this process's own, whose exact bytes it can read back.
  const [command, args] = exactCommand(limited(binaryFile), given);
  const { promise, resolve, reject } = Promise.withResolvers<readonly [number | null, NodeJS.Signals | null]>();
  const child = spawn(command, args, { stdio: "inherit" });
  child.on("error", reject);
  child.on("exit", (code, signal) => { resolve([code, signal]); });
  const [exited, stopped] = await promise;
  return stopped === null ? exited ?? 1 : stoppedBy(binaryFile, stopped);
};

/**
 * Writes an emitted C program under out/, named after its source file, and compiles it with the runtime.
 * @param {string} file The program's source file.
 * @param {string} emitted The emitted C.
 * @param {NodeJS.ProcessEnv} environment The environment the program will run in, which says how to build it.
 * @returns {Promise<string>} The binary.
 */
const buildC = async (file: string, emitted: string, environment: Readonly<NodeJS.ProcessEnv> = process.env): Promise<string> => {
  const sourceFile = outputFile(file, ".c");
  const binaryFile = outputFile(file, "-c");
  await writeFile(sourceFile, emitted);
  await compileC(sourceFile, binaryFile, environment);
  return binaryFile;
};

// Compiles the emitted C program and runs it; its exit code becomes this process's.
const runC = async (file: string, emitted: string, given: readonly string[]): Promise<void> => {
  process.exitCode = await executeLimited(await buildC(file, emitted), given);
};

export { buildC, limited, outputDirectory, outputFile, runC };

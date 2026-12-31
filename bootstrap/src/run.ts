import { defaultJavaScriptPointerWidth, representsAsNumber } from "#src/types/integers.ts";
import { exactCommand, exactWords } from "#runtime/exact-words.ts";
import { flushFiles, io, reporter } from "#runtime/io.ts";
import { mkdir, writeFile } from "node:fs/promises";
import type { EmittedModule } from "#src/target/emitted-module.ts";
import type { Ending } from "#src/target/main-result.ts";
import { execFile } from "node:child_process";
import { importEmitted } from "#src/target/emitted-module.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

type Target = "ts" | "c";

// An emitted program to run. `ending` says whether main's result or the test report gives the exit code, and `given` are
// The arguments the program is started with.
interface Program { readonly emitted: string; readonly ending: Ending; readonly given: readonly string[] }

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
// The address-space cap makes its allocation fail (lumo.c aborts on a failed malloc) and the timeout stops a program that never ends.
// ASan reserves terabytes of address space for its shadow memory at start, so under LUMO_ASAN only the timeout applies.
const memoryLimitGiB = 2;
const bytesPerGiB = 1_073_741_824;
const timeLimitSeconds = 60;
const millisecondsPerSecond = 1000;

// A trap ends the program with 101, as Rust's panic does, apart from the small codes programs return (ltir.typ, runtime).
const trapCode = 101;
// POSIX keeps the low 8 bits of an exit code.
const exitCodes = 256n;

interface Ran { readonly stdout: string; readonly stderr: string; readonly code: number }

const signalOf = (error: unknown): string | undefined => error instanceof Error && "signal" in error && typeof error.signal === "string" ? error.signal : undefined;

const text = (value: unknown): string => typeof value === "string" ? value : "";

// What a program that exited with a nonzero code wrote, and the code; undefined for any other failure.
const exitedWith = (error: unknown): Ran | undefined => {
  if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "number") {return undefined;}
  return { stdout: "stdout" in error ? text(error.stdout) : "", stderr: "stderr" in error ? text(error.stderr) : "", code: error.code };
};

// The command that runs the binary under the limits, and its environment.
const limited = (binaryFile: string, given: readonly string[]): { readonly command: readonly [string, readonly string[]]; readonly env: NodeJS.ProcessEnv } => asan
  ? { command: exactCommand([binaryFile], given), env: { ...process.env, ASAN_OPTIONS: process.env.ASAN_OPTIONS ?? asanOptions } }
  : { command: exactCommand(["prlimit", `--as=${memoryLimitGiB * bytesPerGiB}`, "--", binaryFile], given), env: process.env };

const executeLimited = async (binaryFile: string, given: readonly string[]): Promise<Ran> => {
  const { command: [command, args], env } = limited(binaryFile, given);
  try {
    return { ...await executeFile(command, args, { env, timeout: timeLimitSeconds * millisecondsPerSecond, killSignal: "SIGKILL" }), code: 0 };
  } catch (error) {
    const signal = signalOf(error);
    const exited = exitedWith(error);
    if (signal === undefined && exited !== undefined) {return exited;}
    if (signal === undefined) {throw error;}
    throw new Error(`${binaryFile} was stopped by ${signal} (limits: ${asan ? "" : `${memoryLimitGiB} GiB address space, `}${timeLimitSeconds} s)`, { cause: error });
  }
};

const runC = async (file: string, { emitted, given }: Program): Promise<void> => {
  const sourceFile = outputFile(file, ".c");
  const binaryFile = outputFile(file, "-c");
  await writeFile(sourceFile, emitted);
  await compileC(sourceFile, binaryFile);
  const result = await executeLimited(binaryFile, given);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
};

// Ends the run with main's result as the exit code, or under lumo test with the report's.
const finish = (result: unknown, ending: Ending): void => {
  if (ending === "test") {
    process.exitCode = reporter.summary();
    return;
  }
  const code = typeof result === "number" || typeof result === "bigint" ? BigInt(result) : undefined;
  process.exitCode = code === undefined ? 0 : Number((code % exitCodes + exitCodes) % exitCodes);
};

// A trap the JavaScript runtime raises is an Error whose message starts with "lumo: "; any other error is the bootstrap's.
const trapped = (error: unknown): void => {
  if (!(error instanceof Error) || !error.message.startsWith("lumo: ")) {throw error;}
  flushFiles();
  reporter.crashed();
  process.stderr.write(`${error.message}\n`);
  process.exitCode = trapCode;
};

const imported = async (file: string, emitted: string): Promise<EmittedModule> => {
  const moduleFile = outputFile(file, ".ts");
  await writeFile(moduleFile, emitted);
  const module = await importEmitted(`${pathToFileURL(moduleFile).href}?v=${Date.now()}`);
  if (module === undefined) {throw new Error(`${file} does not declare fn main`);}
  return module;
};

const runTypeScript = async (file: string, { emitted, ending, given }: Program): Promise<void> => {
  const module = await imported(file, emitted);
  try {
    const words = exactWords(given);
    const result = module.main(() => io({ words, wide: !representsAsNumber("usize", defaultJavaScriptPointerWidth) }));
    flushFiles();
    finish(result, ending);
  } catch (error) { trapped(error); } finally { flushFiles(); }
};

// Writes the emitted program under out/, named after the source file, and runs it there.
const runEmitted = async (target: Target, file: string, program: Program): Promise<void> => {
  await mkdir(outputDirectory, { recursive: true });
  await (target === "c" ? runC(file, program) : runTypeScript(file, program));
};

export { type Target, runEmitted };
export type { Ending, Run } from "#src/target/main-result.ts";

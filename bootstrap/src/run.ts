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

const executeFile = promisify(execFile);
const outputDirectory = path.resolve(import.meta.dirname, "..", "out");
const runtimeDirectory = path.resolve(import.meta.dirname, "..", "runtime");

const outputFile = (file: string, suffix: string): string => path.resolve(outputDirectory, `${path.basename(file, path.extname(file))}${suffix}`);

const compileC = async (sourceFile: string, binaryFile: string): Promise<void> => {
  const checkFlag = process.env.LUMO_CHECK === undefined ? [] : ["-DLUMO_CHECK"];
  await executeFile("mise", ["-C", path.resolve(import.meta.dirname, "..", ".."), "exec", "--", "zig", "cc", "-O1", "-g", ...checkFlag, sourceFile, path.resolve(runtimeDirectory, "lumo.c"), "-I", runtimeDirectory, "-o", binaryFile], {
    env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: path.resolve(outputDirectory, ".zig-cache") },
  });
};

// A compiled program that allocates without end once grew to 29.6 GB and OOM-killed the whole machine.
// The address-space cap makes its allocation fail (lumo.c aborts on a failed malloc) and the timeout stops a program that never ends.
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

const executeLimited = async (binaryFile: string): Promise<Ran> => {
  try {
    return { ...await executeFile("prlimit", [`--as=${memoryLimitGiB * bytesPerGiB}`, "--", binaryFile], { timeout: timeLimitSeconds * millisecondsPerSecond, killSignal: "SIGKILL" }), code: 0 };
  } catch (error) {
    const signal = signalOf(error);
    const exited = exitedWith(error);
    if (signal === undefined && exited !== undefined) {return exited;}
    if (signal === undefined) {throw error;}
    throw new Error(`${binaryFile} was stopped by ${signal} (limits: ${memoryLimitGiB} GiB address space, ${timeLimitSeconds} s)`, { cause: error });
  }
};

const runC = async (file: string, emitted: string): Promise<void> => {
  const sourceFile = outputFile(file, ".c");
  const binaryFile = outputFile(file, "-c");
  await writeFile(sourceFile, emitted);
  await compileC(sourceFile, binaryFile);
  const result = await executeLimited(binaryFile);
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

const runTypeScript = async (file: string, emitted: string, ending: Ending): Promise<void> => {
  const module = await imported(file, emitted);
  try {
    const result = module.main(io);
    flushFiles();
    finish(result, ending);
  } catch (error) { trapped(error); } finally { flushFiles(); }
};

// Writes the emitted program under out/, named after the source file, and runs it there; ending says whether main's
// Result or the test report gives the exit code.
const runEmitted = async (target: Target, file: string, { emitted, ending }: { readonly emitted: string; readonly ending: Ending }): Promise<void> => {
  await mkdir(outputDirectory, { recursive: true });
  await (target === "c" ? runC(file, emitted) : runTypeScript(file, emitted, ending));
};

export { type Target, runEmitted };
export type { Ending, Run } from "#src/target/main-result.ts";

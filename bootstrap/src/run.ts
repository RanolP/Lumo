import { mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { importEmitted } from "#src/target/emitted-module.ts";
import { io } from "#runtime/io.ts";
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

const signalOf = (error: unknown): string | undefined => error instanceof Error && "signal" in error && typeof error.signal === "string" ? error.signal : undefined;

const executeLimited = async (binaryFile: string): Promise<{ stdout: string; stderr: string }> => {
  try {
    return await executeFile("prlimit", [`--as=${memoryLimitGiB * bytesPerGiB}`, "--", binaryFile], { timeout: timeLimitSeconds * millisecondsPerSecond, killSignal: "SIGKILL" });
  } catch (error) {
    const signal = signalOf(error);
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
};

const runTypeScript = async (file: string, emitted: string): Promise<void> => {
  const moduleFile = outputFile(file, ".ts");
  await writeFile(moduleFile, emitted);
  const module = await importEmitted(`${pathToFileURL(moduleFile).href}?v=${Date.now()}`);
  if (module === undefined) {throw new Error(`${file} does not declare fn main`);}
  module.main(io);
};

// Writes the emitted program under out/, named after the source file, and runs it there.
const runEmitted = async (target: Target, file: string, emitted: string): Promise<void> => {
  await mkdir(outputDirectory, { recursive: true });
  await (target === "c" ? runC(file, emitted) : runTypeScript(file, emitted));
};

export { type Target, runEmitted };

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

const runC = async (file: string, emitted: string): Promise<void> => {
  const sourceFile = outputFile(file, ".c");
  const binaryFile = outputFile(file, "-c");
  await writeFile(sourceFile, emitted);
  await compileC(sourceFile, binaryFile);
  const result = await executeFile(binaryFile);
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

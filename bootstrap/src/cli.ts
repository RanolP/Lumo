import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { check, checkLmir } from "./check.ts";
import { emitC } from "./emit-c.ts";
import { emit } from "./emit.ts";
import { lower } from "./lower.ts";
import { parse, parseLmir } from "./parse.ts";
import { print } from "./print.ts";
import { io } from "../runtime/io.ts";

const executeFile = promisify(execFile);
const usage = "usage: node src/cli.ts <run|check|emit|lower> [--target ts|c] file.(ltir|lmir)";

const main = async (): Promise<void> => {
  const [command, ...arguments_] = process.argv.slice(2);
  const targetIndex = arguments_.indexOf("--target");
  const target = targetIndex === -1 ? "ts" : arguments_[targetIndex + 1];
  const files = targetIndex === -1 ? arguments_ : arguments_.filter((_argument, index) => index !== targetIndex && index !== targetIndex + 1);
  const file = files[0];
  if (target !== "ts" && target !== "c") throw new Error(usage);
  if (file === undefined || (command !== "run" && command !== "check" && command !== "emit" && command !== "lower")) throw new Error(usage);
  const absoluteFile = resolve(file);
  const extension = extname(file);
  if (extension !== ".ltir" && extension !== ".lmir") throw new Error(usage);
  const source = await readFile(absoluteFile, "utf8");
  const input = extension === ".lmir" ? parseLmir(source) : parse(source);
  if (extension === ".lmir") checkLmir(input);
  else check(input);
  const program = extension === ".lmir" ? lower(input) : input;
  if (extension === ".lmir") check(program);
  if (command === "lower") {
    process.stdout.write(print(program));
    return;
  }
  if (command === "check") return;
  const emitted = target === "c" ? emitC(program) : emit(program);
  if (command === "emit") {
    process.stdout.write(emitted);
    return;
  }
  const outputDirectory = resolve(import.meta.dirname, "..", "out");
  await mkdir(outputDirectory, { recursive: true });
  if (target === "c") {
    const sourceFile = resolve(outputDirectory, `${basename(file, extension)}.c`);
    const binaryFile = resolve(outputDirectory, `${basename(file, extension)}-c`);
    const runtimeDirectory = resolve(import.meta.dirname, "..", "runtime");
    await writeFile(sourceFile, emitted);
    const checkFlag = process.env.LUMO_CHECK === undefined ? [] : ["-DLUMO_CHECK"];
    await executeFile("mise", ["-C", resolve(import.meta.dirname, "..", ".."), "exec", "--", "zig", "cc", "-O1", "-g", ...checkFlag, sourceFile, resolve(runtimeDirectory, "lumo.c"), "-I", runtimeDirectory, "-o", binaryFile], {
      env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: resolve(outputDirectory, ".zig-cache") },
    });
    const result = await executeFile(binaryFile);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    return;
  }
  const outputFile = resolve(outputDirectory, `${basename(file, extension)}.ts`);
  await writeFile(outputFile, emitted);
  const module = await import(`${pathToFileURL(outputFile).href}?v=${Date.now()}`) as { main?: (effects: typeof io) => unknown };
  if (module.main === undefined) throw new Error(`${file} does not declare fn main`);
  module.main(io);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

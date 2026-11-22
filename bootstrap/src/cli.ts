import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { check } from "./check.ts";
import { emit } from "./emit.ts";
import { parse } from "./parse.ts";
import { io } from "../runtime/io.ts";

const usage = "usage: node src/cli.ts <run|check|emit> file.ltir";

const main = async (): Promise<void> => {
  const [command, file] = process.argv.slice(2);
  if (file === undefined || (command !== "run" && command !== "check" && command !== "emit")) throw new Error(usage);
  const absoluteFile = resolve(file);
  const program = parse(await readFile(absoluteFile, "utf8"));
  check(program);
  if (command === "check") return;
  const source = emit(program);
  if (command === "emit") {
    process.stdout.write(source);
    return;
  }
  const outputDirectory = resolve(import.meta.dirname, "..", "out");
  await mkdir(outputDirectory, { recursive: true });
  const outputFile = resolve(outputDirectory, `${basename(file, ".ltir")}.ts`);
  await writeFile(outputFile, source);
  const module = await import(`${pathToFileURL(outputFile).href}?v=${Date.now()}`) as { main?: (effects: typeof io) => unknown };
  if (module.main === undefined) throw new Error(`${file} does not declare fn main`);
  module.main(io);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

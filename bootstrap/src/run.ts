import { defaultJavaScriptPointerWidth, representsAsNumber } from "#src/types/integers.ts";
import { endFiles, io, reporter, trapped } from "#runtime/io.ts";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { outputDirectory, outputFile, runC } from "#src/run-c.ts";
import type { EmittedModule } from "#src/target/emitted-module.ts";
import type { Ending } from "#src/target/main-result.ts";
import { exactWords } from "#runtime/exact-words.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { pathToFileURL } from "node:url";

type Target = "ts" | "c";

// An emitted program to run. `ending` says whether main's result or the test report gives the exit code, and `given` are
// The arguments the program is started with.
interface Program { readonly emitted: string; readonly ending: Ending; readonly given: readonly string[] }


// POSIX keeps the low 8 bits of an exit code.
const exitCodes = 256n;

// Ends the run with main's result as the exit code, or under lumo test with the report's.
const finish = (result: unknown, ending: Ending): void => {
  if (ending === "test") {
    process.exitCode = reporter.summary();
    return;
  }
  const code = typeof result === "number" || typeof result === "bigint" ? BigInt(result) : undefined;
  process.exitCode = code === undefined ? 0 : Number((code % exitCodes + exitCodes) % exitCodes);
};

const imported = async (file: string, emitted: string): Promise<EmittedModule> => {
  const moduleFile = outputFile(file, ".ts");
  // Another run of the program may be importing the file, so it is replaced whole.
  const written = `${moduleFile}.${process.pid}`;
  await writeFile(written, emitted);
  await rename(written, moduleFile);
  const module = await importEmitted(`${pathToFileURL(moduleFile).href}?v=${Date.now()}`);
  if (module === undefined) {throw new Error(`${file} does not declare fn main`);}
  return module;
};

const runTypeScript = async (file: string, { emitted, ending, given }: Program): Promise<void> => {
  const module = await imported(file, emitted);
  try {
    const words = exactWords(given);
    const result = module.main(() => io({ words, wide: !representsAsNumber("usize", defaultJavaScriptPointerWidth) }));
    finish(result, ending);
  } catch (error) { process.exitCode = trapped(error, reporter); }
  process.exitCode = endFiles(Number(process.exitCode ?? 0));
};

// Writes the emitted program under out/, named after the source file, and runs it there.
const runEmitted = async (target: Target, file: string, program: Program): Promise<void> => {
  await mkdir(outputDirectory, { recursive: true });
  await (target === "c" ? runC(file, program.emitted, program.given) : runTypeScript(file, program));
};

export { type Program, type Target, runEmitted };
export type { Ending, Run } from "#src/target/main-result.ts";

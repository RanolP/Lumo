import type { Run, Target } from "#src/run.ts";
import { reported, toLtir, withTestMain } from "./compile.ts";
import type { Dialect } from "./compile.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import path from "node:path";
import { print } from "./print.ts";
import { printProjection } from "#src/lipir/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { runEmitted } from "#src/run.ts";

type Command = "run" | "test" | "check" | "emit" | "lower" | "project";

interface Invocation {
  readonly command: string | undefined;
  readonly target: string | undefined;
  readonly file: string | undefined;
  // What follows `--`, the arguments of the program that run or test starts.
  readonly given: readonly string[];
}

interface Request {
  readonly command: Command;
  readonly target: Target;
  readonly file: string;
  readonly dialect: Dialect;
  // The module a Lumo file is, whose main the program starts at; LTIR and LMIR files name their main main.
  readonly root: string | undefined;
  readonly given: readonly string[];
}

type Action = (program: TypedProgram, request: Request) => Promise<void> | void;

const usage = "usage: node src/cli.ts <run|test|check|emit|lower|project> [--target ts|c] file.(ltir|lmir|lumo) [-- argument...]";

// The node binary and this script come before the command; `--target` and its value may sit anywhere after it.
const readInvocation = (argv: readonly string[]): Invocation => {
  const separator = argv.indexOf("--");
  const [own, given] = separator === -1 ? [argv, []] : [argv.slice(0, separator), argv.slice(separator + 1)];
  const [_node, _script, command, ...words] = own;
  const targetIndex = words.indexOf("--target");
  if (targetIndex === -1) {return { command, target: "ts", file: words.at(0), given };}
  return {
    command,
    target: words.at(targetIndex + 1),
    file: words.find((_word, index) => index !== targetIndex && index !== targetIndex + 1),
    given,
  };
};

const isCommand = (value: string | undefined): value is Command => value === "run" || value === "test" || value === "check" || value === "emit" || value === "lower" || value === "project";

const dialectOf = (file: string): Dialect | undefined => {
  const extension = path.extname(file);
  if (extension === ".ltir") {return "ltir";}
  if (extension === ".lumo") {return "lumo";}
  return extension === ".lmir" ? "lmir" : undefined;
};

const validate = ({ command, target, file, given }: Invocation): Request => {
  if (target !== "ts" && target !== "c") {throw new Error(usage);}
  if (file === undefined || !isCommand(command)) {throw new Error(usage);}
  if (given.length > 0 && command !== "run" && command !== "test") {throw new Error(usage);}
  const dialect = dialectOf(file);
  if (dialect === undefined) {throw new Error(usage);}
  return { command, target, file, dialect, root: dialect === "lumo" ? path.basename(file, path.extname(file)) : undefined, given };
};

const emitFor = (target: Target, program: TypedProgram, run: Partial<Run>): string => target === "c" ? emitC(program, run) : emit(program, run);

const actions: Readonly<Record<Command, Action>> = {
  check: () => {
    // Producing the program already checked it; there is nothing to print.
  },
  lower: (program) => {
    process.stdout.write(print(program));
  },
  project: (program) => {
    process.stdout.write(printProjection(program));
  },
  emit: (program, { target, root }) => {
    process.stdout.write(target === "c" ? emitC(program, { root }) : emit(program, { mode: "ts", root }));
  },
  run: async (program, { target, file, root, given }) => {
    await runEmitted(target, file, { emitted: emitFor(target, program, { ending: "exit", root }), ending: "exit", given });
  },
  // A Lumo file gets the main that runs its #[test] fns; an LTIR or LMIR file writes that main itself.
  test: async (program, { target, file, root, given }) => {
    await runEmitted(target, file, { emitted: emitFor(target, program, { ending: "test", root }), ending: "test", given });
  },
};

const main = async (): Promise<void> => {
  const request = validate(readInvocation(process.argv));
  const written = await readFile(path.resolve(request.file), "utf8");
  const source = request.command === "test" && request.dialect === "lumo" ? withTestMain(written) : written;
  const moduleName = request.root ?? path.basename(request.file, path.extname(request.file));
  const core = await readCoreModules();
  const compiled = (): TypedProgram => {
    try {
      return toLtir(source, request.dialect, { moduleName, core });
    } catch (error) {
      throw new Error(reported(error, moduleName), { cause: error });
    }
  };
  await actions[request.command](compiled(), request);
};

try {
  await main();
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

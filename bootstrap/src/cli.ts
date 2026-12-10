import type { Dialect } from "./compile.ts";
import type { Target } from "#src/run.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import path from "node:path";
import { print } from "./print.ts";
import { printProjection } from "#src/lipir/print.ts";
import { readCoreModules } from "#src/core-files.ts";
import { readFile } from "node:fs/promises";
import { runEmitted } from "#src/run.ts";
import { toLtir } from "./compile.ts";

type Command = "run" | "check" | "emit" | "lower" | "project";

interface Invocation {
  readonly command: string | undefined;
  readonly target: string | undefined;
  readonly file: string | undefined;
}

interface Request {
  readonly command: Command;
  readonly target: Target;
  readonly file: string;
  readonly dialect: Dialect;
}

type Action = (program: TypedProgram, request: Request) => Promise<void> | void;

const usage = "usage: node src/cli.ts <run|check|emit|lower|project> [--target ts|c] file.(ltir|lmir|lumo)";

// The node binary and this script come before the command; `--target` and its value may sit anywhere after it.
const readInvocation = (argv: readonly string[]): Invocation => {
  const [_node, _script, command, ...arguments_] = argv;
  const targetIndex = arguments_.indexOf("--target");
  if (targetIndex === -1) {return { command, target: "ts", file: arguments_.at(0) };}
  return {
    command,
    target: arguments_.at(targetIndex + 1),
    file: arguments_.find((_argument, index) => index !== targetIndex && index !== targetIndex + 1),
  };
};

const isCommand = (value: string | undefined): value is Command => value === "run" || value === "check" || value === "emit" || value === "lower" || value === "project";

const dialectOf = (file: string): Dialect | undefined => {
  const extension = path.extname(file);
  if (extension === ".ltir") {return "ltir";}
  if (extension === ".lumo") {return "lumo";}
  return extension === ".lmir" ? "lmir" : undefined;
};

const validate = ({ command, target, file }: Invocation): Request => {
  if (target !== "ts" && target !== "c") {throw new Error(usage);}
  if (file === undefined || !isCommand(command)) {throw new Error(usage);}
  const dialect = dialectOf(file);
  if (dialect === undefined) {throw new Error(usage);}
  return { command, target, file, dialect };
};

const emitFor = (target: Target, program: TypedProgram): string => target === "c" ? emitC(program) : emit(program);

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
  emit: (program, { target }) => {
    process.stdout.write(emitFor(target, program));
  },
  run: async (program, { target, file }) => {
    await runEmitted(target, file, emitFor(target, program));
  },
};

const main = async (): Promise<void> => {
  const request = validate(readInvocation(process.argv));
  const source = await readFile(path.resolve(request.file), "utf8");
  const moduleName = path.basename(request.file, path.extname(request.file));
  await actions[request.command](toLtir(source, request.dialect, { moduleName, core: await readCoreModules() }), request);
};

try {
  await main();
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

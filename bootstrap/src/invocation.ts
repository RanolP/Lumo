import type { Target } from "#src/run.ts";
import type { TextProgram } from "#src/liblumoc/index.ts";
import path from "node:path";

// What the command line asks for (cli.ts).

type Dialect = TextProgram["dialect"] | "lumo";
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

export { readInvocation, validate };
export type { Command, Request };

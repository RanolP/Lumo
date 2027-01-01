import type { Command, Request } from "#src/invocation.ts";
import type { Program, Run, Target } from "#src/run.ts";
import { emit, print } from "#src/liblumoc/index.ts";
import type { Ltir } from "#src/liblumoc/index.ts";
import { got } from "#src/compiled.ts";
import { printProjection } from "#src/lipir/print.ts";
import { runEmitted } from "#src/run.ts";

type Action = (program: Ltir, request: Request) => Promise<void> | void;

const codeFor = (target: Target, program: Ltir, ending?: Run["ending"]): string => {
  const { diagnostics, code } = emit(program, target === "c" ? { backend: "c", ending } : { backend: "js", ending, mode: ending === undefined ? "ts" : "js" });
  return got(diagnostics, code);
};

// The program a run or test starts: what the target's emitter wrote, and what gives the exit code.
const emittedProgram = (program: Ltir, { command, target, given }: Request): Program => {
  const ending = command === "test" ? "test" : "exit";
  return { emitted: codeFor(target, program, ending), ending, given };
};

const started: Action = async (program, request) => { await runEmitted(request.target, request.file, emittedProgram(program, request)); };

const actions: Readonly<Record<Command, Action>> = {
  check: () => {
    // Producing the program already checked it; there is nothing to print.
  },
  lower: ({ program }) => { process.stdout.write(print(program)); },
  project: ({ program }) => { process.stdout.write(printProjection(program)); },
  emit: (program, { target }) => { process.stdout.write(codeFor(target, program)); },
  run: started,
  // A Lumo file gets the main that runs its #[test] fns; an LTIR or LMIR file writes that main itself.
  test: started,
};

export { actions, emittedProgram };

import type { Command, Request } from "#src/invocation.ts";
import type { Program, Run, Target } from "#src/run.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { print } from "#src/print.ts";
import { printProjection } from "#src/lipir/print.ts";
import { runEmitted } from "#src/run.ts";

type Action = (program: TypedProgram, request: Request) => Promise<void> | void;

const emitFor = (target: Target, program: TypedProgram, run: Partial<Run>): string => target === "c" ? emitC(program, run) : emit(program, run);

// The program a run or test starts: what the target's emitter wrote, and what gives the exit code.
const emittedProgram = (program: TypedProgram, { command, target, root, given }: Request): Program => {
  const ending = command === "test" ? "test" : "exit";
  return { emitted: emitFor(target, program, { ending, root }), ending, given };
};

const started: Action = async (program, request) => { await runEmitted(request.target, request.file, emittedProgram(program, request)); };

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
  run: started,
  // A Lumo file gets the main that runs its #[test] fns; an LTIR or LMIR file writes that main itself.
  test: started,
};

export { actions, emittedProgram };

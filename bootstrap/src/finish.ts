import { check, checkLmir } from "#src/typing/program.ts";
import type { Program } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { lower } from "#src/lowering/lower.ts";

// Checks an LMIR program, lowers it to LTIR, re-checks it and annotates what each abort owes.
export const finishLmir = (program: Program): TypedProgram => {
  const lowered = lower(checkLmir(program));
  return annotateAbortOwed(check(lowered));
};

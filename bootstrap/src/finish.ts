import { check, checkLmir } from "#src/typing/program.ts";
import type { Program } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { loopTailCalls } from "#src/lowering/tail-loops.ts";
import { lower } from "#src/lowering/lower.ts";

// Checks an LMIR program, lowers it to LTIR, checks it, turns its self tail calls into loops, re-checks it and annotates
// What each abort owes.
export const finishLmir = (program: Program): TypedProgram => {
  const lowered = check(lower(checkLmir(program)));
  return annotateAbortOwed(check(loopTailCalls(lowered)));
};

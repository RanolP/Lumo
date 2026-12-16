import { check, checkLmir } from "#src/typing/program.ts";
import type { Program } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { loopTailCalls } from "#src/lowering/tail-loops.ts";
import { lower } from "#src/lowering/lower.ts";
import { optimize } from "#src/optimize/optimize.ts";

// Checks an LMIR program, optimizes it (ltir.typ, 최적화), re-checks it, lowers it to LTIR, checks it, turns its self
// Tail calls into loops, re-checks it and annotates what each abort owes.
export const finishLmir = (program: Program): TypedProgram => {
  checkLmir(program);
  const optimized = optimize(program);
  const lowered = check(lower(checkLmir(optimized)));
  return annotateAbortOwed(check(loopTailCalls(lowered)));
};

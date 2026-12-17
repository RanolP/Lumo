import { check, checkLmir, validateLmir } from "#src/typing/program.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import type { Program } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { loopTailCalls } from "#src/lowering/tail-loops.ts";
import { lower } from "#src/lowering/lower.ts";
import { optimize } from "#src/optimize/optimize.ts";

// Checks an LMIR program, optimizes it (ltir.typ, 최적화), re-checks it, lowers it to LTIR, checks it, turns its self
// Tail calls into loops, re-checks it and annotates what each abort owes. The first check and the optimization may take
// What they give from a cache.
export const finishLmir = (program: Program, cache?: Readonly<CompileCache>): TypedProgram => {
  validateLmir(program, cache);
  const optimized = optimize(program, cache);
  const lowered = check(lower(checkLmir(optimized)));
  return annotateAbortOwed(check(loopTailCalls(lowered)));
};

import type { FunctionDeclaration, Program } from "#src/syntax.ts";
import { LtirTypeError, bug } from "#src/diagnostic.ts";
import type { TypedFunctionDeclaration, TypedProgram } from "#src/typing/typed.ts";
import type { Queries } from "#src/query.ts";
import type { Stage } from "#src/finish-cache.ts";
import { ambient } from "#src/query.ts";
import { annotateFunction } from "#src/lowering/abort-cleanup.ts";
import { loopFunction } from "#src/lowering/tail-loops.ts";
import { lowerDeclaration } from "#src/lowering/lower.ts";
import { optimize } from "#src/optimize/optimize.ts";
import { throughStage } from "#src/finish-cache.ts";
import { validateLmir } from "#src/typing/program.ts";

// The optimized LMIR checked again and lowered to LTIR.
const lowering: Stage<FunctionDeclaration> = { kind: "lumo.ltir.lower", lmir: true, after: (typed, { globals, aliases }) => lowerDeclaration(typed, globals, aliases) };
// The LTIR checked, with its self tail calls turned into loops.
const looping: Stage<FunctionDeclaration> = { kind: "lumo.ltir.loop", lmir: false, after: (typed, { aliases }) => loopFunction(typed, aliases) };
// That checked again, with what each abort owes.
const annotating: Stage<TypedFunctionDeclaration> = { kind: "lumo.ltir.typed", lmir: false, after: (typed, { globals }) => annotateFunction(typed, globals) };

/**
 * Checks an LMIR program, optimizes it (ltir.typ, 최적화), re-checks it, lowers it to LTIR, checks it, turns its self tail
 * calls into loops, re-checks it and annotates what each abort owes. Each step is a query for each function.
 * @param {Program} program - The linked LMIR program.
 * @param {Queries} queries - The queries' handler.
 * @returns {TypedProgram} The checked LTIR program.
 */
export const finishLmir = (program: Program, queries: Queries = ambient): TypedProgram => {
  validateLmir(program, queries);
  const optimized = optimize(program, queries);
  // The program passed the LMIR check, where its author's errors are (docs/layers.md): what a later one finds is a mistake here.
  try {
    const lowered = throughStage(lowering, optimized, queries);
    const looped = throughStage(looping, lowered, queries);
    return throughStage(annotating, looped, queries);
  } catch (error) {
    if (!(error instanceof LtirTypeError)) { throw error; }
    return bug(error.loc, `a checked program does not lower: ${error.said}`);
  }
};

export { validateLmir } from "#src/typing/program.ts";

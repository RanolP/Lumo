import { check, checkLmir } from "#src/typing/program.ts";
import { parse, parseLmir } from "./parse.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { lower } from "#src/lowering/lower.ts";

export type Dialect = "ltir" | "lmir";

/**
 * Parses, checks, and for LMIR lowers, re-checks and annotates what each abort owes.
 * @param {string} source The program text.
 * @param {Dialect} dialect Which language the text is written in.
 * @returns {TypedProgram} The checked LTIR program.
 */
export const toLtir = (source: string, dialect: Dialect): TypedProgram => {
  if (dialect === "ltir") {return annotateAbortOwed(check(parse(source)));}
  const lowered = lower(checkLmir(parseLmir(source)));
  return annotateAbortOwed(check(lowered));
};

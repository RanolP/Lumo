import { check, checkLmir } from "#src/typing/program.ts";
import { parse, parseLmir } from "./parse.ts";
import type { IntegerOptions } from "#src/lumo/config.ts";
import type { Program } from "#src/syntax.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { lower } from "#src/lowering/lower.ts";
import { lowerModule } from "#src/lumo/lowering/declarations.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";

// The module name Lumo variant tags carry when the source has no file: toLtir gets a string, not a path.
const defaultModuleName = "main";

export type Dialect = "ltir" | "lmir" | "lumo";

// Checks an LMIR program, lowers it to LTIR, re-checks it and annotates what each abort owes.
export const finishLmir = (program: Program): TypedProgram => {
  const lowered = lower(checkLmir(program));
  return annotateAbortOwed(check(lowered));
};

/**
 * Parses, checks, and for LMIR lowers, re-checks and annotates what each abort owes.
 * @param {string} source The program text.
 * @param {Dialect} dialect Which language the text is written in.
 * @param {IntegerOptions} options Lumo integer options and the module name used in variant tags.
 * @returns {TypedProgram} The checked LTIR program.
 */
export const toLtir = (source: string, dialect: Dialect, options: IntegerOptions & { readonly moduleName?: string } = {}): TypedProgram => {
  if (dialect === "ltir") {return annotateAbortOwed(check(parse(source)));}
  const program = dialect === "lumo" ? lowerModule(elaborate(parseLumo(source), { defaultInteger: options.defaultInteger ?? { kind: "integer", name: "i32" } }), options.moduleName ?? defaultModuleName) : parseLmir(source);
  return finishLmir(program);
};

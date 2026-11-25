import { extname } from "node:path";
import { check, checkLmir } from "#src/typing/program.ts";
import { lower } from "#src/lowering/lower.ts";
import { annotateAbortOwed } from "#src/lowering/abort-cleanup.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { parse, parseLmir } from "./parse.ts";

export type Dialect = "ltir" | "lmir";

/** Maps a file extension to its dialect; throws Error(`unsupported file extension '${extension}'`) otherwise. */
export const dialectOf = (path: string): Dialect => {
  const extension = extname(path);
  if (extension === ".ltir") {return "ltir";}
  if (extension === ".lmir") {return "lmir";}
  throw new Error(`unsupported file extension '${extension}'`);
};

/** Parses, checks, and for LMIR lowers, re-checks and annotates what each abort owes. Returns checked LTIR. */
export const toLtir = (source: string, dialect: Dialect): TypedProgram => {
  if (dialect === "ltir") {return check(parse(source));}
  const lowered = lower(checkLmir(parseLmir(source)));
  return annotateAbortOwed(check(lowered));
};

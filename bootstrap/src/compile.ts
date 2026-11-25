import { extname } from "node:path";
import { check, checkLmir } from "#src/typing/program.ts";
import { lower } from "#src/lowering/lower.ts";
import { parse, parseLmir } from "./parse.ts";
import type { Program } from "./syntax.ts";

export type Dialect = "ltir" | "lmir";

/** Maps a file extension to its dialect; throws Error(`unsupported file extension '${extension}'`) otherwise. */
export const dialectOf = (path: string): Dialect => {
  const extension = extname(path);
  if (extension === ".ltir") {return "ltir";}
  if (extension === ".lmir") {return "lmir";}
  throw new Error(`unsupported file extension '${extension}'`);
};

/** Parses, checks, and for LMIR lowers then re-checks. Returns checked LTIR. */
export const toLtir = (source: string, dialect: Dialect): Program => {
  if (dialect === "ltir") {
    const program = parse(source);
    check(program);
    return program;
  }
  const lmir = parseLmir(source);
  checkLmir(lmir);
  const program = lower(lmir);
  check(program);
  return program;
};

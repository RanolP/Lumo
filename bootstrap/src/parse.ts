import type { LmirProgram, Program } from "./syntax.ts";
import { DeclarationParser } from "./parse/declaration-parser.ts";
import { createCursor } from "./parse/cursor.ts";

const parseSource = (source: string, lmir: boolean): Program => new DeclarationParser(createCursor(source, lmir)).program();

export const parse = (source: string): Program => parseSource(source, false);
export const parseLmir = (source: string): LmirProgram => parseSource(source, true);
export { LtirSyntaxError } from "./parse/syntax-error.ts";

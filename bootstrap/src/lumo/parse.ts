import type { Declaration, Module } from "#src/lumo/syntax.ts";
import { DeclarationParser } from "#src/lumo/parse/declaration-parser.ts";
import { createCursor } from "#src/lumo/parse/cursor.ts";
import { createSourceReader } from "#src/lumo/lex/source-reader.ts";
import { lex } from "#src/lumo/lex/lexer.ts";

export const parse = (source: string): Module => {
  const tokens = lex(source);
  const reader = createSourceReader(source);
  while (reader.peek() !== "") { reader.take(); }
  const cursor = createCursor(tokens, reader.loc());
  const declarations: Declaration[] = [];
  const parser = new DeclarationParser(cursor);
  while (cursor.peek() !== undefined) { declarations.push(parser.declaration()); }
  return { kind: "module", declarations, loc: { line: 1, column: 1 } };
};

// Parsing (tooling.typ, 질의 목록): each top-level declaration of a module is a query keyed by its text and anchor, with
// Its locs anchored to it, so an edit to one declaration parses that one again and leaves the others' trees, locs
// Included, as they were. When a piece does not parse, the module is parsed whole: that throws the error at its place in
// The module, or, when the split was wrong, gives the module with locs counted from its first line.
import type { Declaration, Module } from "#src/lumo/syntax.ts";
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { Chunk } from "#src/lumo/chunks.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Queries } from "#src/query.ts";
import { ambient } from "#src/query.ts";
import { chunksOf } from "#src/lumo/chunks.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";

const isDeclarations = (value: unknown): value is readonly Declaration[] => Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "kind" in item);

const parsedChunk = (chunk: Readonly<Chunk>, queries: Queries): readonly Declaration[] => queries.run({
  kind: "lumo.parse", key: `${chunk.anchor}\n${chunk.text}`, compute: () => readLumo(chunk.text, chunk.anchor).declarations, encode: toJson,
  decode: (text) => { const declarations: unknown = fromJson(text); return isDeclarations(declarations) ? declarations : undefined; },
});

const whole = (source: string): Module => readLumo(source);

/**
 * A Lumo module's syntax tree.
 * @param {string} source - The module's text.
 * @param {Queries} queries - The handler of the parse queries.
 * @returns {Module} The module.
 */
const parse = (source: string, queries: Queries = ambient): Module => {
  try {
    return { kind: "module", declarations: chunksOf(source).flatMap((chunk) => parsedChunk(chunk, queries)), loc: { line: 1, column: 1 } };
  } catch (error) {
    if (!(error instanceof LumoSyntaxError)) { throw error; }
    return whole(source);
  }
};

export { parse };

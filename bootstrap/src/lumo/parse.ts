// Parsing, a query keyed by the source (tooling.typ, 질의 목록): every link reads the same core modules again, and a
// Tool with a runtime parses each source once per machine. A source that does not parse is not kept: it is parsed again,
// To throw its error.
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { Queries } from "#src/query.ts";
import { ambient } from "#src/query.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";

const isModule = (value: unknown): value is Module => typeof value === "object" && value !== null && "kind" in value && value.kind === "module";

/**
 * A Lumo source's syntax tree.
 * @param {string} source - The source.
 * @param {Queries} queries - The handler of the parse query.
 * @returns {Module} The module.
 */
const parse = (source: string, queries: Queries = ambient): Module => queries.run({
  kind: "lumo.parse", key: source, compute: () => readLumo(source), encode: toJson,
  decode: (text) => { const module: unknown = fromJson(text); return isModule(module) ? module : undefined; },
});

export { parse };

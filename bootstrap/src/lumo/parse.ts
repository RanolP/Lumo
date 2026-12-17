// Parsing, the slowest step of a check that finds the rest cached: each source is read once per process, since every link
// Reads the same core modules again and the AST is never changed, and, once a tool keeps parses in its cache, once per
// Machine (tooling.typ, 증분 검사). A source that does not parse is parsed again, to throw its error.
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";

const kind = "lumo.parse";
const read = new Map<string, Module>();
const kept: { cache: Readonly<CompileCache> | undefined } = { cache: undefined };

const isModule = (value: unknown): value is Module => typeof value === "object" && value !== null && "kind" in value && value.kind === "module";

/**
 * Keeps every parse of this process in a cache too, or in none: a tool sets this once, before it reads packages.
 * @param {CompileCache} cache - The cache; none to stop keeping them.
 */
const keepParses = (cache?: Readonly<CompileCache>): void => { kept.cache = cache; };

const parsed = (source: string): Module => {
  const { cache } = kept;
  const key = cache?.hash(source);
  const found = cache === undefined || key === undefined ? undefined : cache.get(kind, key);
  const module: unknown = found === undefined ? undefined : fromJson(found);
  if (isModule(module)) { return module; }
  const fresh = readLumo(source);
  if (cache !== undefined && key !== undefined) { cache.set(kind, key, toJson(fresh)); }
  return fresh;
};

const parse = (source: string): Module => {
  const known = read.get(source) ?? parsed(source);
  read.set(source, known);
  return known;
};

export { keepParses, parse };

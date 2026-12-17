// Each LMIR function's check, kept in a cache across links and processes (tooling.typ, 증분 검사). A function's key is
// The function as linked and the part of the program it can see: the signatures, type aliases and caps it names, and
// Those they name in turn. A signature added elsewhere leaves it alone. Locs are left out of the key, since checking reads
// Them only to report an error: a function keeps its verdict while lines above it move. Only passing is kept; a function
// That fails is checked again, so its error says where it is now.
import type { CompileCache } from "#src/lumo/config.ts";
import type { Environment } from "#src/typing/context.ts";
import type { FunctionDeclaration } from "#src/syntax.ts";
import { checkFunctions } from "#src/typing/functions.ts";

const kind = "lumo.check";
const passed = "ok";
const bigintTag = "$bigint";

// A value as JSON without its locs.
const withoutLocs = (value: unknown): string => JSON.stringify(value, (key, item: unknown): unknown => {
  if (typeof item === "bigint") { return { [bigintTag]: item.toString() }; }
  return key === "loc" ? undefined : item;
});

// Every string in a value, as names appear in LMIR.
const strings = (value: unknown): readonly string[] => {
  if (typeof value === "string") { return [value]; }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap((item) => strings(item)) : [];
};

// The part of the environment a function can see: what it names, and what that names, by name.
const visible = (environment: Readonly<Environment>, declaration: Readonly<FunctionDeclaration>): Readonly<Record<string, unknown>> => {
  const seen = new Map<string, unknown>();
  const pending = [...strings(declaration)];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const entries = [environment.functions.get(name), environment.aliases.get(name), environment.capabilities.get(name)];
    const entry = seen.has(name) || entries.every((each) => each === undefined) ? undefined : entries;
    if (entry !== undefined) {
      seen.set(name, entry);
      pending.push(...strings(entry));
    }
  }
  return Object.fromEntries([...seen.keys()].toSorted().map((name) => [name, seen.get(name)]));
};

/**
 * Checks each function of an LMIR program in order, as checkFunctions does, skipping those the cache says passed with
 * the same code and the same view of the program.
 * @param {Environment} environment - The program's signatures, type aliases and caps.
 * @param {readonly FunctionDeclaration[]} functions - The functions to check, in program order.
 * @param {CompileCache} cache - Where verdicts are kept.
 */
const checkFunctionsCached = (environment: Readonly<Environment>, functions: readonly Readonly<FunctionDeclaration>[], cache: Readonly<CompileCache>): void => {
  for (const declaration of functions) {
    const key = cache.hash(withoutLocs({ declaration, visible: visible(environment, declaration) }));
    if (cache.get(kind, key) !== passed) {
      checkFunctions(environment, [declaration]);
      cache.set(kind, key, passed);
    }
  }
};

export { checkFunctionsCached };

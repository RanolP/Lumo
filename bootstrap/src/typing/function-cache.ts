// Each LMIR function's check, a query (tooling.typ, 질의 목록). A function's key is
// The function as linked and the part of the program it can see: the signatures, type aliases and caps it names, and
// Those they name in turn. A signature added elsewhere leaves it alone. Locs are left out of the key, since checking reads
// Them only to report an error: a function keeps its verdict while lines above it move. Only passing is kept; a function
// That fails is checked again, so its error says where it is now.
import type { Environment } from "#src/typing/context.ts";
import type { FunctionDeclaration } from "#src/syntax.ts";
import type { Queries } from "#src/query.ts";
import { checkFunctions } from "#src/typing/functions.ts";
import { stringsIn } from "#src/strings-in.ts";

const kind = "lumo.check";
const passed = "ok";
const bigintTag = "$bigint";

// A value as JSON without its locs.
const withoutLocs = (value: unknown): string => JSON.stringify(value, (key, item: unknown): unknown => {
  if (typeof item === "bigint") { return { [bigintTag]: item.toString() }; }
  return key === "loc" ? undefined : item;
});

// What a name stands for in an environment, and the names in that, once per environment however many functions see it.
type Seen = readonly [readonly unknown[], ReadonlySet<string>] | undefined;
const entries = new WeakMap<Readonly<Environment>, Map<string, Seen>>();
const entryOf = (environment: Readonly<Environment>, name: string): Seen => {
  const known = entries.get(environment) ?? new Map<string, Seen>();
  entries.set(environment, known);
  if (known.has(name)) { return known.get(name); }
  const found = [environment.functions.get(name), environment.aliases.get(name), environment.capabilities.get(name)];
  const entry: Seen = found.every((each) => each === undefined) ? undefined : [found, stringsIn(found)];
  known.set(name, entry);
  return entry;
};

// The part of the environment a function can see: what it names, and what that names, by name.
const visible = (environment: Readonly<Environment>, declaration: Readonly<FunctionDeclaration>): Readonly<Record<string, unknown>> => {
  const seen = new Map<string, unknown>();
  const pending = [...stringsIn(declaration)];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const entry = seen.has(name) ? undefined : entryOf(environment, name);
    if (entry !== undefined) {
      seen.set(name, entry[0]);
      pending.push(...entry[1]);
    }
  }
  return Object.fromEntries([...seen.keys()].toSorted().map((name) => [name, seen.get(name)]));
};

/**
 * Checks each function of an LMIR program in order, as checkFunctions does, skipping those the cache says passed with
 * the same code and the same view of the program.
 * @param {Environment} environment - The program's signatures, type aliases and caps.
 * @param {readonly FunctionDeclaration[]} functions - The functions to check, in program order.
 * @param {Queries} queries - The handler of each function's check.
 */
const checkFunctionsCached = (environment: Readonly<Environment>, functions: readonly Readonly<FunctionDeclaration>[], queries: Queries): void => {
  for (const declaration of functions) {
    const key = queries.hash(withoutLocs({ declaration, visible: visible(environment, declaration) }));
    queries.run({
      kind, key, encode: (verdict) => verdict, decode: (text) => (text === passed ? passed : undefined),
      compute: () => { checkFunctions(environment, [declaration]); return passed; },
    });
  }
};

export { checkFunctionsCached, visible };

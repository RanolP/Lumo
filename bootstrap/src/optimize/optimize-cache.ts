// Each function's optimization, kept in a cache across builds (tooling.typ, 증분 검사). The optimizer reads the function
// And, by name, what it reaches: the functions it may inline, their bodies and the calls in them, which say whether they
// Are small and outside any recursive cycle, and the signatures, types and caps they name. A function's key is its own
// Declaration and every declaration it reaches, each as written, locs included, since the optimized body keeps them.
// The decoder also asks whether a name is a global, so that no binder shadows one; which names it asks about is known
// Only once it has run, so an entry keeps the answers it got and is used only while every one is the same.
import type { Declaration, FunctionDeclaration, Program } from "#src/syntax.ts";
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { CompileCache } from "#src/lumo/config.ts";
import type { Reserved } from "#src/optimize/decode.ts";
import { stringsIn } from "#src/strings-in.ts";

const kind = "lumo.optimize";

interface Entry { readonly declaration: FunctionDeclaration; readonly asked: readonly (readonly [string, boolean])[] }

const isEntry = (value: unknown): value is Entry => typeof value === "object" && value !== null && "declaration" in value && "asked" in value && Array.isArray(value.asked);

// The declarations of a program by name, each one's hash and the names it reaches, found once however many functions
// Reach it.
class Reach {
  readonly #cache: Readonly<CompileCache>;
  readonly #declarations: ReadonlyMap<string, Declaration>;
  readonly #hashes = new Map<string, string>();
  readonly #names = new Map<string, readonly string[]>();

  public constructor(program: Readonly<Program>, cache: Readonly<CompileCache>) {
    this.#cache = cache;
    this.#declarations = new Map(program.declarations.map((declaration) => [declaration.name, declaration]));
  }

  // The key of a function: the hash of every declaration it reaches, itself among them, by name.
  public keyOf(declaration: Readonly<FunctionDeclaration>): string {
    const reached = new Set<string>();
    const pending = [declaration.name];
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      if (!reached.has(name) && this.#declarations.has(name)) {
        reached.add(name);
        pending.push(...this.#namesIn(name));
      }
    }
    // Functions in one recursive cycle reach the same declarations, so the key names which one it is.
    return this.#cache.hash(JSON.stringify([declaration.name, [...reached].toSorted().map((name) => [name, this.#hashOf(name)])]));
  }

  #namesIn(name: string): readonly string[] {
    const known = this.#names.get(name);
    if (known !== undefined) { return known; }
    const names = [...stringsIn(this.#declarations.get(name))].filter((each) => this.#declarations.has(each));
    this.#names.set(name, names);
    return names;
  }

  #hashOf(name: string): string {
    const known = this.#hashes.get(name);
    if (known !== undefined) { return known; }
    const hash = this.#cache.hash(toJson(this.#declarations.get(name)));
    this.#hashes.set(name, hash);
    return hash;
  }
}

// The reserved names, noting each name asked about and the answer.
const asking = (reserved: Reserved): { readonly reserved: Reserved; readonly asked: ReadonlyMap<string, boolean> } => {
  const asked = new Map<string, boolean>();
  return { asked, reserved: { has: (name): boolean => { const answer = reserved.has(name); asked.set(name, answer); return answer; } } };
};

/**
 * A function optimized: from the cache when its key and the answers its decoder got are the same, else by optimizing it.
 * @param {FunctionDeclaration} declaration - The function as linked.
 * @param {object} scene - The cache, the program's reach, its reserved names, and how to optimize the function.
 * @returns {FunctionDeclaration} The optimized function.
 */
const optimizeCached = (declaration: Readonly<FunctionDeclaration>, scene: { readonly cache: Readonly<CompileCache>; readonly reach: Readonly<Reach>; readonly reserved: Reserved; readonly optimize: (reserved: Reserved) => FunctionDeclaration }): FunctionDeclaration => {
  const { cache, reach, reserved } = scene;
  const key = reach.keyOf(declaration);
  const found = cache.get(kind, key);
  const entry: unknown = found === undefined ? undefined : fromJson(found);
  if (isEntry(entry) && entry.asked.every(([name, answer]) => reserved.has(name) === answer)) { return entry.declaration; }
  const recording = asking(reserved);
  const optimized = scene.optimize(recording.reserved);
  cache.set(kind, key, toJson({ declaration: optimized, asked: [...recording.asked] }));
  return optimized;
};

export { Reach, optimizeCached };
export type { CompileCache } from "#src/lumo/config.ts";
export type { Reserved } from "#src/optimize/decode.ts";

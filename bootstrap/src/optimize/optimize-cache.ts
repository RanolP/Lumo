// Each function's optimization, a query (tooling.typ, 질의 목록). The optimizer reads the function
// And, by name, what it reaches: the functions it may inline, their bodies and the calls in them, which say whether they
// Are small and outside any recursive cycle, and the signatures, types and caps they name. A function's key is its own
// Declaration and every declaration it reaches, each as written, locs included, since the optimized body keeps them.
// The decoder also asks whether a name is a global, so that no binder shadows one; which names it asks about is known
// Only once it has run, so it asks them as questions, whose answers the runtime keeps with the value.
import type { Declaration, FunctionDeclaration, Program } from "#src/syntax.ts";
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { Queries } from "#src/query.ts";
import type { Reserved } from "#src/optimize/decode.ts";
import { stringsIn } from "#src/strings-in.ts";

const kind = "lumo.optimize";

// The declarations of a program by name, each one's hash and the names it reaches, found once however many functions
// Reach it.
class Reach {
  readonly #queries: Queries;
  readonly #declarations: ReadonlyMap<string, Declaration>;
  readonly #hashes = new Map<string, string>();
  readonly #names = new Map<string, readonly string[]>();

  public constructor(program: Readonly<Program>, queries: Queries) {
    this.#queries = queries;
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
    return this.#queries.hash(JSON.stringify([declaration.name, [...reached].toSorted().map((name) => [name, this.#hashOf(name)])]));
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
    const hash = this.#queries.hash(toJson(this.#declarations.get(name)));
    this.#hashes.set(name, hash);
    return hash;
  }
}

const isFunction = (value: unknown): value is FunctionDeclaration => typeof value === "object" && value !== null && "kind" in value && value.kind === "functionDeclaration";
const yes = "yes";

/**
 * A function optimized, a query whose decoder asks which names are globals.
 * @param {FunctionDeclaration} declaration - The function as linked.
 * @param {object} scene - The queries' handler, the program's reach, its reserved names, and how to optimize the function.
 * @returns {FunctionDeclaration} The optimized function.
 */
const optimizeCached = (declaration: Readonly<FunctionDeclaration>, scene: { readonly queries: Queries; readonly reach: Readonly<Reach>; readonly reserved: Reserved; readonly optimize: (reserved: Reserved) => FunctionDeclaration }): FunctionDeclaration => scene.queries.run({
  kind, key: scene.reach.keyOf(declaration), encode: toJson,
  decode: (text) => { const value: unknown = fromJson(text); return isFunction(value) ? value : undefined; },
  compute: (ask) => scene.optimize({ has: (name): boolean => ask({ kind: "lumo.global", key: name }) === yes }),
}, (question) => (scene.reserved.has(question.key) ? yes : "no"));

export { Reach, optimizeCached };
export type { Queries } from "#src/query.ts";
export type { Reserved } from "#src/optimize/decode.ts";

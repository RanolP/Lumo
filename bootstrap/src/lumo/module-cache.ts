// Each module's lowering, a query (tooling.typ, 질의 목록), keyed as module-keys.ts keys it. Lowering also reads the effects
// Of the functions a module imports, which their bodies decide: it asks for each one, locs left out too, so a kept
// Lowering is used only while they are the same.
import type { Answer, Queries } from "#src/query.ts";
import type { EffectReference, Program } from "#src/syntax.ts";
import { fromJson, toJson, toJsonWithout } from "#src/lumo/cache-json.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LtirTypeError } from "#src/diagnostic.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { ambient } from "#src/query.ts";
import { inModuleLocs } from "#src/lumo/anchors.ts";
import { lowerModule } from "#src/lumo/lowering/module.ts";

type Declarations = Program["declarations"];
type Effects = Readonly<ReadonlyMap<string, readonly EffectReference[]>>;
// What a module's lowering gives: its declarations, or the error it stopped at.
type Entry = { readonly declarations: Declarations } | { readonly error: { readonly syntax: boolean; readonly loc: Loc; readonly message: string } };

// How a module is elaborated when its lowering is not kept, or when options.observe forces it.
interface Lowering {
  readonly name: string;
  readonly key: string;
  readonly imported: Effects;
  readonly elaborate: () => ElaboratedModule;
  readonly options: LinkOptions;
}

const kind = "lumo.lower";

// A value as JSON without its locs.
const withoutLocs = (value: unknown): string => toJsonWithout(value, new Set(["loc"]));
const effectsText = (effects: Effects, name: string): string => (effects.has(name) ? withoutLocs(effects.get(name)) : "");

const rethrow = (error: Readonly<Extract<Entry, { readonly error: unknown }>["error"]>): never => {
  throw error.syntax ? new LumoSyntaxError(error.loc, error.message) : new LtirTypeError(error.loc, error.message);
};

// A user error to keep: one with a loc, from the parser or the type checker. Internal errors are not kept.
const kept = (error: unknown): Entry | undefined => {
  if (!(error instanceof LtirTypeError || error instanceof LumoSyntaxError)) { return undefined; }
  const message = error.message.replace(/^\d+:\d+: /u, "");
  return { error: { syntax: error instanceof LumoSyntaxError, loc: error.loc, message } };
};

const effectsKind = "lumo.effects";

// The lowering of a module: its elaboration's or its lowering's error is a value too, and is thrown again by the caller.
const lowering = (request: Readonly<Lowering>, elaborated: () => ElaboratedModule): ((ask: Answer) => Entry) => (ask: Answer): Entry => {
  try {
    const module = elaborated();
    for (const binding of module.imported) { ask({ kind: effectsKind, key: binding.name }); }
    return { declarations: inModuleLocs(lowerModule(module, request.name, { imported: request.imported }).declarations, request.name) };
  } catch (error) {
    const entry = kept(error);
    if (entry === undefined) { throw error; }
    return entry;
  }
};

const isEntry = (value: unknown): value is Entry => typeof value === "object" && value !== null && ("declarations" in value || "error" in value);

/**
 * A module's LMIR declarations, a query that asks for the effects of the functions the module imports. Options.observe
 * Meets the module first, with its elaboration to force.
 * @param {Lowering} request - The module, its key, the effects of the functions it may import, and how to elaborate it.
 * @returns {Declarations} The module's LMIR declarations.
 */
const lowerCached = (request: Readonly<Lowering>): Declarations => {
  const { queries = ambient, observe } = request.options;
  const once: { module?: ElaboratedModule } = {};
  const elaborated = (): ElaboratedModule => { once.module ??= request.elaborate(); return once.module; };
  observe?.(request.name, request.key, elaborated);
  const entry = queries.run({
    kind, key: request.key, compute: lowering(request, elaborated), encode: toJson,
    decode: (text) => { const value: unknown = fromJson(text); return isEntry(value) ? value : undefined; },
  }, (question) => effectsText(request.imported, question.key));
  return "error" in entry ? rethrow(entry.error) : entry.declarations;
};

/**
 * Checks a module's contract checks once for all that they read, a query. A failure is not kept.
 * @param {Queries | undefined} queries - The handler; the process's memory by default.
 * @param {readonly string[]} read - The keys of the modules the module depends on, its own among them.
 * @param {() => void} check - Throws when the checks are ill typed.
 */
const checkedContracts = (queries: Queries | undefined, read: readonly string[], check: () => void): void => {
  (queries ?? ambient).run({
    kind: "lumo.contracts", key: JSON.stringify(read), encode: (value) => value, decode: (text) => text,
    compute: () => { check(); return "checked"; },
  });
};

export { checkedContracts, lowerCached };
export { isContractCheck } from "#src/lumo/lowering/contract-checks.ts";
export { dependencies, moduleKeys } from "#src/lumo/module-keys.ts";
export { proveContracts } from "#src/lumo/verify/program.ts";
export type { Graph } from "#src/lumo/module-keys.ts";

// Each module's elaboration and lowering, a query (tooling.typ, 질의 목록). A module's
// Key is its source, its name and scope, the integer types linked, and the interfaces of the modules it depends on: what
// It imports, core, and every module that declares an impl in the packages those are in, since unnamed impls are found
// Without an import but only in the package of their cap or type (lumo.typ, orphan 규칙). An interface is a module with
// Its fn bodies and locs left out: no module's LMIR holds another's locs (imported-effects.ts). Lowering also reads the
// Effects of the functions a module imports, which their bodies decide: it asks for each one, locs left out too, so a
// Kept lowering is used only while they are the same.
import type { Answer, Queries } from "#src/query.ts";
import type { EffectReference, Program } from "#src/syntax.ts";
import { fromJson, toJson } from "#src/lumo/cache-json.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LtirTypeError } from "#src/diagnostic.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { ambient } from "#src/query.ts";
import { inModuleLocs } from "#src/lumo/anchors.ts";
import { lowerModule } from "#src/lumo/lowering/module.ts";

type Declarations = Program["declarations"];
type Effects = Readonly<ReadonlyMap<string, readonly EffectReference[]>>;
// What a module's lowering gives: its declarations, or the error it stopped at.
type Entry = { readonly declarations: Declarations } | { readonly error: { readonly syntax: boolean; readonly loc: Loc; readonly message: string } };

// The modules of a link, as linkLmir has them.
interface Graph {
  readonly parsed: Readonly<ReadonlyMap<string, Module>>;
  readonly sources: Readonly<ReadonlyMap<string, string>>;
  readonly scopes: Readonly<ReadonlyMap<string, Readonly<Record<string, string>>>>;
  readonly resolve: (importer: string, imported: string) => string;
  readonly packageOf: (module: string) => string;
}

// How a module is elaborated when its lowering is not kept, or when options.observe forces it.
interface Lowering {
  readonly name: string;
  readonly key: string;
  readonly imported: Effects;
  readonly elaborate: () => ElaboratedModule;
  readonly options: LinkOptions;
}

const kind = "lumo.lower";
const coreName = "core";

// A value as JSON without its locs.
const withoutLocs = (value: unknown): string => toJson(JSON.parse(toJson(value), (key, item: unknown) => (key === "loc" ? undefined : item)));

// A module without its fn bodies and locs.
const interfaceOf = (module: Readonly<Module>): string => withoutLocs({ ...module, declarations: module.declarations.map((declaration) => JSON.parse(toJson(declaration), (key, item: unknown) => (key === "body" ? undefined : item)) as unknown) });

const importsOf = (graph: Readonly<Graph>, name: string): readonly string[] => (graph.parsed.get(name)?.declarations ?? []).flatMap((declaration) => (declaration.kind === "importDeclaration" ? [graph.resolve(name, declaration.path.join("."))] : []));

const declaresImpls = (module: Readonly<Module> | undefined): boolean => module?.declarations.some((declaration) => declaration.kind === "implDeclaration" || declaration.kind === "typeImplDeclaration") ?? false;

// The modules reached from start by imports, start among them.
const closure = (graph: Readonly<Graph>, start: readonly string[]): Readonly<ReadonlySet<string>> => {
  const found = new Set<string>();
  const pending = [...start];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (!found.has(name) && graph.parsed.has(name)) {
      found.add(name);
      pending.push(...importsOf(graph, name));
    }
  }
  return found;
};

// The modules a module's elaboration may read: its imports and core, then the impl modules of every package among them.
const dependencies = (graph: Readonly<Graph>, name: string): readonly string[] => {
  const withImpls = (found: Readonly<ReadonlySet<string>>): Readonly<ReadonlySet<string>> => {
    const packages = new Set([...found].map((module) => graph.packageOf(module)));
    const reached = (module: string): boolean => !found.has(module) && packages.has(graph.packageOf(module)) && declaresImpls(graph.parsed.get(module));
    const impls = [...graph.parsed.keys()].filter((module) => reached(module));
    return impls.length === 0 ? found : withImpls(closure(graph, [...found, ...impls]));
  };
  return [...withImpls(closure(graph, [name, coreName]))].toSorted();
};

/**
 * Each module's key in a link.
 * @param {Queries} queries - The handler, which hashes; the process's memory by default.
 * @param {Graph} graph - The link's modules.
 * @param {readonly string[]} integers - The integer types this round of linking declares.
 * @returns {ReadonlyMap<string, string>} The key of each module.
 */
const moduleKeys = (queries: Queries | undefined, graph: Readonly<Graph>, integers: readonly string[]): ReadonlyMap<string, string> => {
  const { hash } = queries ?? ambient;
  const interfaceHash = (name: string): string => { const module = graph.parsed.get(name); return module === undefined ? "" : hash(interfaceOf(module)); };
  const interfaces = new Map([...graph.parsed.keys()].map((name) => [name, interfaceHash(name)] as const));
  const keyOf = (name: string): string => {
    const read = dependencies(graph, name).filter((module) => module !== name).map((module) => [module, interfaces.get(module) ?? ""]);
    const source = hash(graph.sources.get(name) ?? "");
    return hash(toJson({ name, package: graph.packageOf(name), scope: graph.scopes.get(name) ?? {}, integers, source, dependencies: read }));
  };
  return new Map([...graph.parsed.keys()].map((name) => [name, keyOf(name)] as const));
};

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

export { lowerCached, moduleKeys };
export type { Graph };

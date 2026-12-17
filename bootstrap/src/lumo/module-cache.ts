// Each module's elaboration and lowering, kept in a cache across links and processes (tooling.typ, 증분 검사). A module's
// Key is its source, its name and scope, the integer types linked, and the interfaces of the modules it depends on: what
// It imports, core, and every module that declares an impl in the packages those are in, since unnamed impls are found
// Without an import but only in the package of their cap or type (lumo.typ, orphan 규칙). An interface is a module with
// Its fn bodies and locs left out: no module's LMIR holds another's locs (imported-effects.ts). Lowering also reads the
// Effects of the functions a module imports, which their bodies decide: a cached module keeps the effects it read, locs
// Left out too, and is used only while they are the same.
import type { CompileCache, LinkOptions } from "#src/lumo/config.ts";
import type { EffectReference, Program } from "#src/syntax.ts";
import type { ElaboratedModule } from "#src/lumo/typing/elaborated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LtirTypeError } from "#src/diagnostic.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { lowerModule } from "#src/lumo/lowering/module.ts";

type Declarations = Program["declarations"];
type Effects = Readonly<ReadonlyMap<string, readonly EffectReference[]>>;
// What a cached module holds: its declarations and the effects it read, or the error it stopped at.
type Entry = { readonly declarations: Declarations; readonly reads: readonly (readonly [string, string])[] } | { readonly error: { readonly syntax: boolean; readonly loc: Loc; readonly message: string } };

// The modules of a link, as linkLmir has them.
interface Graph {
  readonly parsed: Readonly<ReadonlyMap<string, Module>>;
  readonly sources: Readonly<ReadonlyMap<string, string>>;
  readonly scopes: Readonly<ReadonlyMap<string, Readonly<Record<string, string>>>>;
  readonly resolve: (importer: string, imported: string) => string;
  readonly packageOf: (module: string) => string;
}

// How a module is elaborated when its lowering is not cached, and whether its elaboration is wanted all the same.
interface Lowering {
  readonly name: string;
  readonly key: string | undefined;
  readonly imported: Effects;
  readonly elaborate: () => ElaboratedModule;
  readonly options: LinkOptions;
}

const kind = "lumo.lower";
const coreName = "core";
const bigintTag = "$bigint";

const toJson = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? { [bigintTag]: item.toString() } : item));
const fromJson = (text: string): unknown => JSON.parse(text, (_key, item: unknown) => (typeof item === "object" && item !== null && bigintTag in item && typeof item[bigintTag] === "string" ? BigInt(item[bigintTag]) : item));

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
 * Each module's cache key in a link, or no keys without a cache.
 * @param {CompileCache | undefined} cache - Where results are kept, which also hashes.
 * @param {Graph} graph - The link's modules.
 * @param {readonly string[]} integers - The integer types this round of linking declares.
 * @returns {ReadonlyMap<string, string>} The key of each module.
 */
const moduleKeys = (cache: Readonly<CompileCache> | undefined, graph: Readonly<Graph>, integers: readonly string[]): ReadonlyMap<string, string> => {
  if (cache === undefined) { return new Map(); }
  const interfaceHash = (name: string): string => { const module = graph.parsed.get(name); return module === undefined ? "" : cache.hash(interfaceOf(module)); };
  const interfaces = new Map([...graph.parsed.keys()].map((name) => [name, interfaceHash(name)] as const));
  const keyOf = (name: string): string => {
    const read = dependencies(graph, name).filter((module) => module !== name).map((module) => [module, interfaces.get(module) ?? ""]);
    const source = cache.hash(graph.sources.get(name) ?? "");
    return cache.hash(toJson({ name, package: graph.packageOf(name), scope: graph.scopes.get(name) ?? {}, integers, source, dependencies: read }));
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

// Elaborates a module, keeping its error under its key: elaboration reads no effects, so its errors depend on the key alone.
const elaborated = (request: Readonly<Lowering>, keep: (entry: Entry) => void): ElaboratedModule => {
  try {
    const module = request.elaborate();
    request.options.observe?.(request.name, module);
    return module;
  } catch (error) {
    const entry = kept(error);
    if (entry !== undefined) { keep(entry); }
    throw error;
  }
};

// Elaborates, unless that is done, and lowers a module, keeping what it gives under its key. A lowering error is not kept.
const computed = (request: Readonly<Lowering>, cache: Readonly<CompileCache> | undefined, observed: ElaboratedModule | undefined): Declarations => {
  const keep = (entry: Entry): void => { if (cache !== undefined && request.key !== undefined) { cache.set(kind, request.key, toJson(entry)); } };
  const module = observed ?? elaborated(request, keep);
  const reads = module.imported.map((binding) => [binding.name, effectsText(request.imported, binding.name)] as const);
  const { declarations } = lowerModule(module, request.name, { imported: request.imported });
  keep({ declarations, reads });
  return declarations;
};

const isEntry = (value: unknown): value is Entry => typeof value === "object" && value !== null && ("declarations" in value || "error" in value);

// The cached lowering of a module, while the effects it read are still the same.
const found = (request: Readonly<Lowering>, cache: Readonly<CompileCache>, key: string): Declarations | undefined => {
  const text = cache.get(kind, key);
  const entry: unknown = text === undefined ? undefined : fromJson(text);
  if (!isEntry(entry)) { return undefined; }
  if ("error" in entry) { return rethrow(entry.error); }
  return entry.reads.every(([name, effects]) => effectsText(request.imported, name) === effects) ? entry.declarations : undefined;
};

/**
 * A module's LMIR declarations: from the cache when its key and the effects it read match, else elaborated and lowered.
 * A module whose elaboration options.observe wants (options.observes, every one by default) is elaborated in any case.
 * @param {Lowering} request - The module, its key, the effects of the functions it may import, and how to elaborate it.
 * @returns {Declarations} The module's LMIR declarations.
 */
const lowerCached = (request: Readonly<Lowering>): Declarations => {
  const { cache, observe, observes } = request.options;
  const observed = observe !== undefined && (observes?.(request.name) ?? true) ? request.elaborate() : undefined;
  if (observed !== undefined) { observe?.(request.name, observed); }
  const cachedDeclarations = cache === undefined || request.key === undefined ? undefined : found(request, cache, request.key);
  return cachedDeclarations ?? computed(request, cache, observed);
};

export { lowerCached, moduleKeys };
export type { Graph };

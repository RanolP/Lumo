// Each module's key (tooling.typ, 질의 목록): its source, its name and scope, the integer types linked, and the interfaces
// Of the modules it depends on: what it imports, core, and every module that declares an impl in the packages those are
// In, since unnamed impls are found without an import but only in the package of their cap or type (lumo.typ, orphan
// 규칙). An interface is a module with its fn bodies and locs left out: no module's LMIR holds another's locs
// (imported-effects.ts).
import { toJson, toJsonWithout } from "#src/lumo/cache-json.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { Queries } from "#src/query.ts";
import { ambient } from "#src/query.ts";
import { contractsIn } from "#src/lumo/contracts.ts";

// The modules of a link, as linkLmir has them.
interface Graph {
  readonly parsed: Readonly<ReadonlyMap<string, Module>>;
  readonly sources: Readonly<ReadonlyMap<string, string>>;
  readonly scopes: Readonly<ReadonlyMap<string, Readonly<Record<string, string>>>>;
  readonly resolve: (importer: string, imported: string) => string;
  readonly packageOf: (module: string) => string;
}

const coreName = "core";

const locs: ReadonlySet<string> = new Set(["loc"]);
const bodiesAndLocs: ReadonlySet<string> = new Set(["body", "loc"]);
// The contracts outside fn bodies are what a module promises its importers.
const bodies: ReadonlySet<string> = new Set(["body"]);

// A value as JSON without its locs.
const withoutLocs = (value: unknown): string => toJsonWithout(value, locs);

// A module without its fn bodies and locs. Its contracts are told apart whole, since a condition's match arms and
// Closures have bodies too.
const interfaceOf = (module: Readonly<Module>): string => `${toJsonWithout(module, bodiesAndLocs)}${withoutLocs(contractsIn(module, bodies).map((contract) => contract.written))}`;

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

export { dependencies, moduleKeys };
export type { Graph };

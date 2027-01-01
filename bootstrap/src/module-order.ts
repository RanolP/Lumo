// The modules a program links and the order it checks them in.
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Loc } from "#src/syntax.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Module } from "#src/lumo/syntax.ts";
import type { SourceOf } from "#src/lumo/anchors.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";
import { placing } from "#src/lumo/anchors.ts";

// Core ships with the toolchain, like Rust's. The caller passes it as the module named core; every other module sees its
// Prelude, integer `+` performs its implicit caps, and the program keeps only the core declarations it reaches.
const coreName = "core";
// Core's submodules, such as core.io, ship with it: they see its prelude, and the program keeps only what it reaches of them.
const isCoreModule = (name: string): boolean => name === coreName || name.startsWith(`${coreName}.`);

// A module's scope maps the longest leading run of an import path's segments it names to the module-name prefix that run
// Stands for, so two packages can each import their own clock. A path the scope does not name is a module name as
// Written. Its package is the one the caller names, as vesta knows each module's owner: a package name may hold
// Dots, as x.unicode.normalizer does, so no segment of the module's name gives it. Core's modules are in the package core.
interface ModuleSource { readonly name: string; readonly source: string; readonly scope?: Readonly<Record<string, string>>; readonly package: string }

// What module an import path written in a module names.
type Resolve = (importer: string, imported: string) => string;
// The package of a linked module, by module name.
type PackageOf = (module: string) => string;
// The syntax tree of each module, by name, made when the link first reaches the module: a program links only the packages
// It reaches, so a module of another package is not parsed.
type Parsing = (name: string) => Module | undefined;

// Core must be among them.
const parsing = (modules: readonly ModuleSource[], sources: Readonly<ReadonlyMap<string, string>>, queries: LinkOptions["queries"]): { readonly parsed: ReadonlyMap<string, Module>; readonly parse: Parsing } => {
  const parsed = new Map<string, Module>();
  const texts = new Map(modules.map((module) => [module.name, module.source] as const));
  const parse: Parsing = (name) => {
    const source = texts.get(name);
    if (source !== undefined && !parsed.has(name)) { parsed.set(name, placing(name, sources, () => parseLumo(source, queries))); }
    return parsed.get(name);
  };
  if (parse(coreName) === undefined) { throw new Error("internal error: linking without the core library"); }
  return { parsed, parse };
};

// An import as written: the module that writes it, the path, and where.
interface Import { readonly importer: string; readonly path: string; readonly loc: Loc }
const importsOf = (importer: string, module: Readonly<Module>): readonly Import[] => module.declarations.flatMap((declaration) => (declaration.kind === "importDeclaration" ? [{ importer, path: declaration.path.join("."), loc: declaration.loc }] : []));

// Throws what is wrong with an import, at the import; the root is imported by none, and its caller gives it.
const wrongIn = (sources: SourceOf) => (by: Readonly<Import> | undefined, message: string): never => {
  if (by === undefined) { throw new Error(`internal error: ${message}`); }
  return placing(by.importer, sources, () => { throw new LumoSyntaxError(by.loc, message); });
};

// Every module of every package the root reaches, its own and core included, dependencies first. A package's modules are all
// Linked, as Rust compiles every module of a crate, so an unnamed impl is seen without an import (lumo.typ, 구현 찾기). The
// Program keeps only what it reaches of packages other than the root's, so the unimported modules do not grow it.
const dependencyOrder = (names: readonly string[], root: string, { parse, resolve, packageOf, sources }: { readonly parse: Parsing; readonly resolve: Resolve; readonly packageOf: PackageOf; readonly sources: SourceOf }): readonly string[] => {
  const order: string[] = [];
  const wrong = wrongIn(sources);
  // Path is the imports that lead to name.
  const visit = (name: string, path: readonly Import[]): void => {
    const start = path.findIndex(({ importer }) => importer === name);
    if (start !== -1) { wrong(path[start], `import cycle: ${[...path.slice(start).map(({ importer }) => importer), name].join(" -> ")}`); }
    if (order.includes(name)) { return; }
    const module = parse(name) ?? wrong(path.at(-1), `unknown module ${name}`);
    for (const imported of importsOf(name, module)) { visit(resolve(name, imported.path), [...path, imported]); }
    order.push(name);
  };
  // Linking a package's module can import another package, whose modules then are all linked too, until no new package is
  // Reached. Core is reached by every module through its prelude.
  const pending = (): readonly string[] => {
    const packages = new Set([coreName, ...order].map((name) => packageOf(name)));
    return names.filter((name) => !order.includes(name) && packages.has(packageOf(name)));
  };
  visit(root, []);
  for (let next = isCoreModule(root) ? [] : pending(); next.length > 0; next = pending()) { for (const name of next) { visit(name, []); } }
  return order;
};

export { coreName, dependencyOrder, isCoreModule, parsing };
export type { ModuleSource, PackageOf, Parsing, Resolve };

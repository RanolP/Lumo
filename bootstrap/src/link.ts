import type { EffectReference, Program } from "#src/syntax.ts";
import { ModuleError, placing, rendering } from "#src/lumo/anchors.ts";
import { declareModule, elaborate } from "#src/lumo/typing/elaborate.ts";
import { finishLmir, validateLmir } from "#src/finish.ts";
import { linkOverIntegers, withIntegerImpls } from "#src/lumo/integer-impls.ts";
import { lowerCached, moduleKeys } from "#src/lumo/module-cache.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";
import { uniqueTypeNames } from "#src/lowering/unique-names.ts";

type Declaration = Program["declarations"][number];

// Core ships with the toolchain, like Rust's. The caller passes it as the module named core; every other module sees its
// Prelude, integer `+` performs its implicit caps, and the program keeps only the core declarations it reaches.
const coreName = "core";
// Core's submodules, such as core.io, ship with it: they see its prelude, and the program keeps only what it reaches of them.
const isCoreModule = (name: string): boolean => name === coreName || name.startsWith(`${coreName}.`);
type Declared = ReturnType<typeof declareModule> & { readonly module: Readonly<Module> };

const hexadecimal = 16;

const fail = (message: string): never => { throw new Error(message); };

// A module's scope maps the longest leading run of an import path's segments it names to the module-name prefix that run
// Stands for, so two packages can each import their own clock. A path the scope does not name is a module name as
// Written. Its package is the one the caller names, as vesta knows each module's owner: a package name may hold
// Dots, as x.unicode.normalizer does, so no segment of the module's name gives it. Core's modules are in the package core.
interface ModuleSource { readonly name: string; readonly source: string; readonly scope?: Readonly<Record<string, string>>; readonly package: string }
type Resolve = (importer: string, imported: string) => string;
// The package of a linked module, by module name.
type PackageOf = (module: string) => string;

// The text of each module, by name.
const sourcesOf = (modules: readonly ModuleSource[]): ReadonlyMap<string, string> => new Map(modules.map((module) => [module.name, module.source] as const));

// The syntax tree of each module, by name; core must be among them.
const parsedModules = (modules: readonly ModuleSource[], sources: Readonly<ReadonlyMap<string, string>>, queries: LinkOptions["queries"]): ReadonlyMap<string, Module> => {
  const parsed = new Map(modules.map((module) => [module.name, placing(module.name, sources, () => parseLumo(module.source, queries))] as const));
  if (!parsed.has(coreName)) { throw new Error("internal error: linking without the core library"); }
  return parsed;
};

const escapeSegment = (part: string): string => part.replaceAll(/[^A-Za-z0-9_]/gu, (character) => `_${character.codePointAt(0)?.toString(hexadecimal) ?? ""}_`);

// The LTIR name of a module's declaration: length-prefixed segments keep it within LTIR's identifier characters and keep
// Different modules apart, and the _L keeps it apart from type variables (ltir.typ, 고유 이름).
const globalName = (module: string, name: string): string => {
  const segments = [...module.split("."), name].map((part) => `${part.length}${escapeSegment(part)}`);
  return `_L${segments.join("")}`;
};

/**
 * The LTIR name of the function a program starts at: the root module's main, or main itself in LTIR written by hand.
 * @param {string | undefined} root The root module, or undefined for LTIR that no module lowered to.
 * @returns {string} The entry function's LTIR name.
 */
const entryName = (root?: string): string => root === undefined ? "main" : globalName(root, "main");

/**
 * The name the root module wrote for one of its declarations, which C extern functions go by, as in lumo_extern_Clock_now.
 * @param {string | undefined} root The root module, or undefined for LTIR that no module lowered to.
 * @param {string} name An LTIR declaration name.
 * @returns {string} The written name when the root declares it, or else name itself.
 */
const rootLocal = (root: string | undefined, name: string): string => {
  if (root === undefined) { return name; }
  const prefix = globalName(root, "").slice(0, -1);
  const local = name.slice(prefix.length).replace(/^\d+/u, "");
  return globalName(root, local) === name ? local : name;
};

const importsOf = (module: Readonly<Module>): readonly string[] => {
  const paths: string[] = [];
  for (const declaration of module.declarations) {
    if (declaration.kind === "importDeclaration") { paths.push(declaration.path.join(".")); }
  }
  return paths;
};

const cycleError = (path: readonly string[], name: string): Error => {
  const cycle = [...path.slice(path.indexOf(name)), name];
  return new ModuleError(name, new Error(`import cycle: ${cycle.join(" -> ")}`));
};

// Every module of every package the root reaches, its own and core included, dependencies first. A package's modules are all
// Linked, as Rust compiles every module of a crate, so an unnamed impl is seen without an import (lumo.typ, 구현 찾기). The
// Program keeps only what it reaches of packages other than the root's, so the unimported modules do not grow it.
const dependencyOrder = (parsed: Readonly<ReadonlyMap<string, Module>>, root: string, { resolve, packageOf }: { readonly resolve: Resolve; readonly packageOf: PackageOf }): readonly string[] => {
  const order: string[] = [];
  const visit = (name: string, path: readonly string[]): void => {
    if (path.includes(name)) { throw cycleError(path, name); }
    if (order.includes(name)) { return; }
    const module = parsed.get(name);
    if (module === undefined) { throw new ModuleError(path.at(-1) ?? name, new Error(`unknown module ${name}`)); }
    for (const imported of importsOf(module)) { visit(resolve(name, imported), [...path, name]); }
    order.push(name);
  };
  visit(root, []);
  if (isCoreModule(root)) { return order; }
  // Linking a package's module can import another package, whose modules then are all linked too, until no new package is
  // Reached. Core is reached by every module through its prelude.
  const pending = (): readonly string[] => {
    const packages = new Set([coreName, ...order].map((name) => packageOf(name)));
    return [...parsed.keys()].filter((name) => !order.includes(name) && packages.has(packageOf(name)));
  };
  for (let next = pending(); next.length > 0; next = pending()) { for (const name of next) { visit(name, []); } }
  return order;
};

// The LTIR effects of every function linked so far, by LTIR name.
const declaredEffects = (declarations: readonly Declaration[]): ReadonlyMap<string, readonly EffectReference[]> => {
  const effects = new Map<string, readonly EffectReference[]>();
  for (const declaration of declarations) {
    if (declaration.kind === "functionDeclaration") { effects.set(declaration.name, declaration.effects); }
  }
  return effects;
};

const Linker = class {
  private readonly root: string;
  private readonly options: LinkOptions;
  private readonly declared = new Map<string, Declared>();
  private readonly declarations: Declaration[] = [];
  // The declarations of packages other than the root's, core among them, which the program keeps only when it reaches them.
  private readonly prunable = new Set<Declaration>();
  private readonly resolve: Resolve;
  private readonly packageOf: PackageOf;
  // Each module's key, which names everything its lowering reads but the effects it asks for.
  private readonly keys: Readonly<ReadonlyMap<string, string>>;
  // The name each module wrote, by LTIR name.
  private readonly sources = new Map<string, string>();
  public constructor(root: string, options: LinkOptions, { resolve, packageOf, keys }: { readonly resolve: Resolve; readonly packageOf: PackageOf; readonly keys: Readonly<ReadonlyMap<string, string>> }) {
    this.root = root;
    this.options = options;
    this.resolve = resolve;
    this.packageOf = packageOf;
    this.keys = keys;
  }
  // Declares a module's headers, its impls' among them. Every module is declared before any is checked, so each finds the
  // Unnamed impls of the whole program, and one instance meets the same impl in every module (lumo.typ, orphan 규칙).
  public headers(name: string, module: Readonly<Module>): void {
    this.declared.set(name, { module, ...declareModule(module, {
      naming: { module: name, package: this.packageOf(name), global: (declared) => this.global(name, declared) },
      resolveImport: (imported) => this.scope(this.resolve(name, imported)),
      linked: () => [...this.declared.values()].map((declared) => declared.scope),
      ...name === coreName ? {} : { prelude: this.scope(coreName) },
    }) });
  }
  // Checks a declared module's bodies and lowers it, after the modules it imports: a query.
  public add(name: string): void {
    const declared = this.declared.get(name);
    if (declared === undefined) { throw new Error(`internal error: ${name} is not declared`); }
    const elaborateModule = (): ReturnType<typeof elaborate> => elaborate(declared.module, { defaultInteger: this.options.defaultInteger ?? { kind: "integer", name: "i32" }, declared });
    const declarations = lowerCached({ name, key: this.keys.get(name) ?? fail(`internal error: ${name} has no key`), imported: declaredEffects(this.declarations), elaborate: elaborateModule, options: this.options });
    if (isCoreModule(name) || this.packageOf(name) !== this.packageOf(this.root)) { for (const declaration of declarations) { this.prunable.add(declaration); } }
    this.declarations.push(...declarations);
  }
  public program(): Program {
    const seen = new Set<string>();
    const declarations = this.used();
    for (const declaration of declarations) {
      if (seen.has(declaration.name)) { throw new ModuleError(this.root, new Error(`internal error: linking defines ${declaration.name} twice`)); }
      seen.add(declaration.name);
    }
    const capabilities = declarations.filter((declaration) => declaration.kind === "capabilityDeclaration");
    const ordered = [...capabilities, ...declarations.filter((declaration) => declaration.kind !== "capabilityDeclaration")];
    return uniqueTypeNames({ declarations: ordered.map((declaration) => this.withSource(declaration)) });
  }
  private withSource(declaration: Declaration): Declaration {
    const source = this.sources.get(declaration.name);
    return source === undefined ? declaration : { ...declaration, source };
  }
  private global(module: string, declared: string): string {
    const name = globalName(module, declared);
    this.sources.set(name, declared);
    return name;
  }
  // A program keeps all of the root's package and only the declarations of other packages, core's among them, that it
  // Reaches. LTIR refers to a declaration by its name, which appears as a string somewhere in the referring declaration.
  private used(): readonly Declaration[] {
    const kept = new Set(this.declarations.filter((declaration) => !this.prunable.has(declaration)));
    const strings = (node: unknown): readonly string[] => {
      if (typeof node === "string") { return [node]; }
      return typeof node === "object" && node !== null ? Object.values(node).flatMap((child) => strings(child)) : [];
    };
    const reached = new Set([...kept].flatMap((declaration) => strings(declaration)));
    let found = [...this.prunable].find((declaration) => !kept.has(declaration) && reached.has(declaration.name));
    while (found !== undefined) {
      kept.add(found);
      for (const name of strings(found)) { reached.add(name); }
      found = [...this.prunable].find((declaration) => !kept.has(declaration) && reached.has(declaration.name));
    }
    return this.declarations.filter((declaration) => kept.has(declaration));
  }
  private scope(name: string): Declared["scope"] {
    const module = this.declared.get(name);
    if (module === undefined) { throw new Error(`internal error: ${name} is not declared`); }
    return module.scope;
  }
};

/**
 * Elaborates every module of every package the root reaches, core's too, and links them into one LMIR program.
 * Every module's declarations get module-qualified LTIR names, the root's too, so the host finds main by entryName.
 * @param {readonly ModuleSource[]} modules The Lumo source of each module, by module name, core among them.
 * @param {string} root The module to compile.
 * @param {LinkOptions} options Lumo integer options, and what sees each elaborated module.
 * @returns {Program} The linked LMIR program, not yet checked.
 */
const linkLmir = (modules: readonly ModuleSource[], root: string, options: LinkOptions = {}): Program => {
  const sources = sourcesOf(modules);
  const parsed = parsedModules(modules, sources, options.queries);
  const scopes = new Map(modules.map((module) => [module.name, module.scope ?? {}] as const));
  const packages = new Map(modules.map((module) => [module.name, module.package] as const));
  const packageOf: PackageOf = (module) => packages.get(module) ?? fail(`internal error: ${module} has no package`);
  // The longest leading run of segments the scope names stands for its prefix (lumo.typ, 모듈): a package name may hold dots.
  const resolve: Resolve = (importer, imported) => {
    const scope = scopes.get(importer) ?? {};
    const segments = imported.split(".");
    const prefix = (length: number): string => segments.slice(0, length).join(".");
    const length = segments.map((_segment, index) => segments.length - index).find((count) => Object.hasOwn(scope, prefix(count)));
    return length === undefined ? imported : [scope[prefix(length)], ...segments.slice(length)].join(".");
  };
  // Every module sees core's prelude, so core comes first.
  const order = [coreName, ...dependencyOrder(parsed, root, { resolve, packageOf }).filter((module) => module !== coreName)];
  const graph = { parsed, sources, scopes, resolve, packageOf };
  return linkOverIntegers(options.defaultInteger?.name ?? "i32", order.map((name) => parsed.get(name)), (integers) => {
    const linker = new Linker(root, options, { resolve, packageOf, keys: moduleKeys(options.queries, graph, [options.defaultInteger?.name ?? "i32", ...integers]) });
    for (const name of order) {
      const module = parsed.get(name) ?? { kind: "module", declarations: [], loc: { line: 1, column: 1 } } as const;
      placing(name, sources, () => { linker.headers(name, name === coreName ? withIntegerImpls(module, integers) : module); });
    }
    for (const name of order) { placing(name, sources, () => { linker.add(name); }); }
    return linker.program();
  });
};

/**
 * Links Lumo modules as linkLmir does, then checks the program, lowers it to LTIR and checks it again.
 * @param {readonly ModuleSource[]} modules The Lumo source of each module, by module name, core among them.
 * @param {string} root The module to compile.
 * @param {LinkOptions} options Lumo integer options, and what sees each elaborated module.
 * @returns {TypedProgram} The linked, checked LTIR program.
 */
const linkLumo = (modules: readonly ModuleSource[], root: string, options: LinkOptions = {}): ReturnType<typeof finishLmir> => {
  const program = linkLmir(modules, root, options);
  return rendering(sourcesOf(modules), () => finishLmir(program, options.queries));
};

/**
 * Links Lumo modules as linkLmir does, then checks the LMIR program for its errors alone, as an editor or a build of a
 * module that makes no artifact does.
 * @param {readonly ModuleSource[]} modules The Lumo source of each module, by module name, core among them.
 * @param {string} root The module to check.
 * @param {LinkOptions} options Lumo integer options, the queries' handler, and what meets each module.
 */
const checkLumo = (modules: readonly ModuleSource[], root: string, options: LinkOptions = {}): void => {
  const program = linkLmir(modules, root, options);
  rendering(sourcesOf(modules), () => { validateLmir(program, options.queries); });
};

export { checkLumo, coreName, entryName, globalName, rootLocal, isCoreModule, linkLmir, linkLumo };
export { ModuleError } from "#src/module-error.ts";
export type { ModuleSource };

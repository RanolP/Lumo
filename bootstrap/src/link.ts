import type { EffectReference, Program } from "#src/syntax.ts";
import { ModuleError, placing, rendering } from "#src/lumo/anchors.ts";
import { checkedContracts, dependencies, isContractCheck, lowerCached, moduleKeys, proveContracts } from "#src/lumo/module-cache.ts";
import { declareModule, elaborate } from "#src/lumo/typing/elaborate.ts";
import { finishLmir, validateLmir } from "#src/finish.ts";
import { linkOverNumbers, withNameableImpls, withNumberImpls } from "#src/lumo/integer-impls.ts";
import type { LinkOptions } from "#src/lumo/config.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { linkedProgram } from "#src/lumo/reached.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";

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
const dependencyOrder = (names: readonly string[], root: string, { parse, resolve, packageOf }: { readonly parse: Parsing; readonly resolve: Resolve; readonly packageOf: PackageOf }): readonly string[] => {
  const order: string[] = [];
  const visit = (name: string, path: readonly string[]): void => {
    if (path.includes(name)) { throw cycleError(path, name); }
    if (order.includes(name)) { return; }
    const module = parse(name);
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
    return names.filter((name) => !order.includes(name) && packages.has(packageOf(name)));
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

// A step run when first asked for, its result kept.
const once = <Result>(step: () => Result): (() => Result) => {
  const kept: { result?: Result } = {};
  return () => {
    kept.result ??= step();
    return kept.result;
  };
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
  private readonly elaborations = new Map<string, () => ReturnType<typeof elaborate>>();
  // Each module's key, which names everything its lowering reads but the effects it asks for.
  private readonly keys: Readonly<ReadonlyMap<string, string>>;
  // The functions that evaluate contracts' terms, of each module that has any.
  private readonly checks = new Map<string, readonly Declaration[]>();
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
      naming: { module: name, package: this.packageOf(name), global: (declared, written) => this.global(name, declared, written) },
      resolveImport: (imported) => this.scope(this.resolve(name, imported)),
      linked: () => [...this.declared.values()].map((declared) => declared.scope),
      ...name === coreName ? {} : { prelude: this.scope(coreName) },
    }) });
  }
  // Checks a declared module's bodies and lowers it, after the modules it imports: a query.
  public add(name: string): void {
    const declared = this.declared.get(name);
    if (declared === undefined) { throw new Error(`internal error: ${name} is not declared`); }
    const elaborateModule = once(() => elaborate(declared.module, { defaultInteger: this.options.defaultInteger ?? { kind: "integer", name: "i32" }, declared }));
    this.elaborations.set(name, elaborateModule);
    const declarations = lowerCached({ name, key: this.keys.get(name) ?? fail(`internal error: ${name} has no key`), imported: declaredEffects(this.declarations), elaborate: elaborateModule, options: this.options });
    this.keep(name, declarations);
  }
  private keep(name: string, declarations: readonly Declaration[]): void {
    // Another package's declarations are kept when named, which a contract's check never is, so it is not prunable.
    if (isCoreModule(name) || this.packageOf(name) !== this.packageOf(this.root)) { for (const declaration of declarations.filter((each) => !isContractCheck(each))) { this.prunable.add(declaration); } }
    this.declarations.push(...declarations);
    const checks = declarations.filter((each) => isContractCheck(each));
    if (checks.length > 0) { this.checks.set(name, checks); }
  }
  public elaborated(name: string): ReturnType<typeof elaborate> {
    return this.elaborations.get(name)?.() ?? fail(`internal error: ${name} is not checked`);
  }
  public program(): Program {
    return this.linked(this.declarations.filter((declaration) => !isContractCheck(declaration)));
  }
  // Checks each module's functions that evaluate contracts' terms, and what they name, with the LMIR check, which reports
  // A body's errors (checkLumo). Nothing else of the program is checked, and a module whose dependencies did not change is
  // Not checked again.
  public checkContracts(readBy: (name: string) => readonly string[]): void {
    for (const [name, checks] of this.checks) {
      const keys = readBy(name).map((module) => this.keys.get(module) ?? fail(`internal error: ${module} has no key`));
      checkedContracts(this.options.queries, keys, () => { this.validate(new Set(checks)); });
    }
  }
  private validate(checks: Readonly<ReadonlySet<Declaration>>): void {
    const others = this.declarations.filter((declaration) => !checks.has(declaration));
    validateLmir(this.linked(this.declarations, new Set(others)), this.options.queries);
  }
  private linked(declarations: readonly Declaration[], prunable: Readonly<ReadonlySet<Declaration>> = this.prunable): Program {
    return linkedProgram({ declarations, prunable, sources: this.sources, root: this.root });
  }
  // A type impl's fn is written under its type, which declared is not.
  private global(module: string, declared: string, written?: string): string {
    const name = globalName(module, declared);
    if (written !== undefined || !this.sources.has(name)) { this.sources.set(name, written ?? declared); }
    return name;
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
  const { parsed, parse } = parsing(modules, sources, options.queries);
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
  const order = [coreName, ...dependencyOrder(modules.map((module) => module.name), root, { parse, resolve, packageOf }).filter((module) => module !== coreName)];
  const defaultInteger = options.defaultInteger?.name ?? "i32";
  const graph = { parsed: withNameableImpls({ defaultInteger, modules: parsed, whole: (name) => packageOf(name) === packageOf(root) }), sources, scopes, resolve, packageOf };
  return linkOverNumbers(defaultInteger, order.map((name) => graph.parsed.get(name)), (numbers) => {
    const keys = moduleKeys(options.queries, graph, [defaultInteger, ...numbers]);
    const linker = new Linker(root, options, { resolve, packageOf, keys });
    for (const name of order) {
      const module = graph.parsed.get(name) ?? { kind: "module", declarations: [], loc: { line: 1, column: 1 } } as const;
      placing(name, sources, () => { linker.headers(name, name === coreName ? withNumberImpls(module, numbers, options.queries) : module); });
    }
    for (const name of order) { placing(name, sources, () => { linker.add(name); }); }
    // Every module is checked by now, so an ill-typed contract has had its own error.
    rendering(sources, () => { linker.checkContracts((name) => dependencies(graph, name)); });
    proveContracts({ order, parsed: graph.parsed, sources, keys, options, dependencies: (name) => dependencies(graph, name), elaborated: (name) => linker.elaborated(name) });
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

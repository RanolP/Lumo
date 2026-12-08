import type { EffectReference, Program } from "#src/syntax.ts";
import type { IntegerOptions } from "#src/lumo/config.ts";
import type { Module } from "#src/lumo/syntax.ts";
import { ModuleError } from "#src/module-error.ts";
import type { TypedProgram } from "#src/typing/typed.ts";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { finishLmir } from "#src/compile.ts";
import { lowerModule } from "#src/lumo/lowering/declarations.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";

type Declaration = Program["declarations"][number];
type Elaborated = ReturnType<typeof elaborate>;

const hexadecimal = 16;

// A module's scope maps the first segment of an import path to the module-name prefix it stands for, so two packages can
// Each import their own clock. A segment the scope does not name is a module name as written.
interface ModuleSource { readonly name: string; readonly source: string; readonly scope?: Readonly<Record<string, string>> }
type Resolve = (importer: string, imported: string) => string;

// Runs one module's step and blames its errors on that module, unless they already name one.
const inModule = <Result>(module: string, step: () => Result): Result => {
  try {
    return step();
  } catch (error) {
    throw error instanceof ModuleError ? error : new ModuleError(module, error);
  }
};

const escapeSegment = (part: string): string => part.replaceAll(/[^A-Za-z0-9_]/gu, (character) => `_${character.codePointAt(0)?.toString(hexadecimal) ?? ""}_`);

// The LTIR name of a declaration of a module other than the root: length-prefixed segments keep it within LTIR's identifier
// Characters and keep different modules apart; a clash with a root name is reported when the program is linked.
const globalName = (module: string, name: string): string => {
  const segments = [...module.split("."), name].map((part) => `${part.length}${escapeSegment(part)}`);
  return `_L${segments.join("")}`;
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

// Modules the root reaches through imports, dependencies first.
const dependencyOrder = (parsed: Readonly<ReadonlyMap<string, Module>>, root: string, resolve: Resolve): readonly string[] => {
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
  private readonly options: IntegerOptions;
  private readonly elaborated = new Map<string, Elaborated>();
  private readonly declarations: Declaration[] = [];
  private readonly resolve: Resolve;
  public constructor(root: string, options: IntegerOptions, resolve: Resolve) {
    this.root = root;
    this.options = options;
    this.resolve = resolve;
  }
  public add(name: string, module: Readonly<Module>): void {
    const elaborated = elaborate(module, {
      defaultInteger: this.options.defaultInteger ?? { kind: "integer", name: "i32" },
      naming: { module: name, global: (declared) => name === this.root ? declared : globalName(name, declared) },
      resolveImport: (imported) => this.scope(this.resolve(name, imported)),
    });
    this.elaborated.set(name, elaborated);
    const program = lowerModule(elaborated, name, { imported: declaredEffects(this.declarations) });
    // Every module declares the runtime capabilities it uses; the program declares each once.
    const fresh = program.declarations.filter((declaration) => declaration.kind !== "capabilityDeclaration" || !this.declares(declaration.name));
    this.declarations.push(...fresh);
  }
  public program(): Program {
    const seen = new Set<string>();
    for (const declaration of this.declarations) {
      if (seen.has(declaration.name)) { throw new ModuleError(this.root, new Error(`linking defines ${declaration.name} twice; rename the root module's ${declaration.name}`)); }
      seen.add(declaration.name);
    }
    const capabilities = this.declarations.filter((declaration) => declaration.kind === "capabilityDeclaration");
    return { declarations: [...capabilities, ...this.declarations.filter((declaration) => declaration.kind !== "capabilityDeclaration")] };
  }
  private declares(name: string): boolean {
    return this.declarations.some((known) => known.kind === "capabilityDeclaration" && known.name === name);
  }
  private scope(name: string): Elaborated["scope"] {
    const module = this.elaborated.get(name);
    if (module === undefined) { throw new Error(`internal error: ${name} is not elaborated`); }
    return module.scope;
  }
};

/**
 * Elaborates the root module and every module it imports, and links them into one checked LTIR program.
 * The root keeps its own names, so its main stays main; other modules' declarations get module-qualified LTIR names.
 * @param {readonly ModuleSource[]} modules The Lumo source of each module, by module name.
 * @param {string} root The module to compile.
 * @param {IntegerOptions} options Lumo integer options.
 * @returns {TypedProgram} The linked, checked LTIR program.
 */
const linkLumo = (modules: readonly ModuleSource[], root: string, options: IntegerOptions = {}): TypedProgram => {
  const parsed = new Map(modules.map((module) => [module.name, inModule(module.name, () => parseLumo(module.source))] as const));
  const scopes = new Map(modules.map((module) => [module.name, module.scope ?? {}] as const));
  const resolve: Resolve = (importer, imported) => {
    const [first = "", ...rest] = imported.split(".");
    return [scopes.get(importer)?.[first] ?? first, ...rest].join(".");
  };
  const linker = new Linker(root, options, resolve);
  for (const name of dependencyOrder(parsed, root, resolve)) {
    inModule(name, () => { linker.add(name, parsed.get(name) ?? { kind: "module", declarations: [], loc: { line: 1, column: 1 } }); });
  }
  return finishLmir(linker.program());
};

export { globalName, linkLumo };
export { ModuleError } from "#src/module-error.ts";
export type { ModuleSource };

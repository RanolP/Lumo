import type { CapabilityDefinition, CapabilityType, ImplDefinition, Type } from "#src/lumo/typing/types.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { inputs } from "#src/lumo/typing/associated.ts";

// A declaration's package is the one its module was linked in; core's built-in types are core's. A module without a name
// Is a package of its own.
const corePackage = "core";
const packageOf = (declared: { readonly package?: string | undefined }): string => declared.package ?? "";

// The package that declares a type's head: an enum's module's, or core's for a built-in type. Other types have no head.
const headPackage = (type: Type): string | undefined => {
  if (type.kind === "enum") { return packageOf(type.definition); }
  return type.kind === "integer" || type.kind === "float" || type.kind === "primitive" ? corePackage : undefined;
};

// The packages whose unnamed impls an instance sees: the cap's and those of the head types of Self and the cap arguments.
// A part not yet known, `open`, may become any type, so every package may hold its impl.
const instancePackages = (definition: Readonly<CapabilityDefinition>, parts: readonly Type[], open: (type: Type) => boolean = () => false): ReadonlySet<string> | undefined => {
  if (parts.some((part) => open(part))) { return undefined; }
  return new Set([packageOf(definition), ...parts.flatMap((part) => headPackage(part) ?? [])]);
};
const packagesOf = (instance: Readonly<CapabilityType>, open?: (type: Type) => boolean): ReadonlySet<string> | undefined => instancePackages(instance.definition, inputs(instance), open);

// Whether an unnamed impl is declared in one of the packages the instance sees, or in any when they are not yet known.
const inPackages = (impl: { readonly package?: string | undefined }, packages: Readonly<ReadonlySet<string>> | undefined): boolean => packages === undefined || packages.has(packageOf(impl));

// The modules a module reaches through imports, core and core's own imports among them.
const importedModules = (environment: Scope): ReadonlySet<Scope> => {
  const modules = new Set<Scope>();
  const visit = (module: Scope): void => {
    if (modules.has(module)) { return; }
    modules.add(module);
    for (const imported of module.imports.values()) { visit(imported); }
  };
  visit(environment.root);
  if (environment.options.prelude !== undefined) { visit(environment.options.prelude); }
  return modules;
};

const declaredImpls = (environment: Scope): readonly ImplDefinition[] => {
  const impls: ImplDefinition[] = [];
  for (const module of environment.options.linked?.() ?? importedModules(environment)) { impls.push(...module.impls.values()); }
  return impls;
};
// The unnamed impls a module may find: in a linked program, those of every module linked, so one instance meets the same
// Impl in every module whatever it imports; else those of the modules it reaches through imports. Which of them an
// Instance sees is the packages' choice, not the imports'.
const reachableImpls = (environment: Scope): readonly ImplDefinition[] => declaredImpls(environment).filter((impl) => impl.view === undefined);
// The views of the caps a module may meet, which make the instances an instance holds and are no impls to find.
const reachableViews = (environment: Scope): readonly ImplDefinition[] => declaredImpls(environment).filter((impl) => impl.view === true);

// An unnamed impl lives in the package that declares its cap or the head type of Self or of a cap argument, so the
// Packages an instance names find every impl that may meet it. A named impl, chosen by with, may live anywhere.
const orphanReason = (impl: Readonly<Pick<ImplDefinition, "name" | "package" | "instance">>): string | undefined => {
  if (impl.name !== undefined || (packagesOf(impl.instance)?.has(packageOf(impl)) ?? true)) { return undefined; }
  return `an unnamed impl belongs to the package that declares ${impl.instance.definition.name} or the head type of Self or of a cap argument; name it and choose it with with`;
};

// The modules whose impls a module names: its own, core and those it imports directly.
const visibleModules = (environment: Scope): readonly Scope[] => [environment, ...environment.options.prelude === undefined ? [] : [environment.options.prelude], ...environment.imports.values()];

export { visibleModules, inPackages, instancePackages, orphanReason, packagesOf, reachableImpls, reachableViews };

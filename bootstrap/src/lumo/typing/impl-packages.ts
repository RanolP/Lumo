import type { CapabilityDefinition, CapabilityType, ImplDefinition, Type } from "#src/lumo/typing/types.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { inputs } from "#src/lumo/typing/associated.ts";

// A module's package is the first segment of its name, as vesta names a package's modules; core's built-in types are
// Core's. A module without a name is a package of its own.
const corePackage = "core";
const packageOf = (module: string | undefined): string => (module ?? "").split(".")[0] ?? "";

// The package that declares a type's head: an enum's module's, or core's for a built-in type. Other types have no head.
const headPackage = (type: Type): string | undefined => {
  if (type.kind === "enum") { return packageOf(type.definition.module); }
  return type.kind === "integer" || type.kind === "primitive" ? corePackage : undefined;
};

// The packages whose unnamed impls an instance sees: the cap's and those of the head types of Self and the cap arguments.
// A part not yet known, `open`, may become any type, so every package may hold its impl.
const instancePackages = (definition: Readonly<CapabilityDefinition>, parts: readonly Type[], open: (type: Type) => boolean = () => false): ReadonlySet<string> | undefined => {
  if (parts.some((part) => open(part))) { return undefined; }
  return new Set([packageOf(definition.module), ...parts.flatMap((part) => headPackage(part) ?? [])]);
};
const packagesOf = (instance: Readonly<CapabilityType>, open?: (type: Type) => boolean): ReadonlySet<string> | undefined => instancePackages(instance.definition, inputs(instance), open);

// Whether an unnamed impl is declared in one of the packages the instance sees, or in any when they are not yet known.
const inPackages = (impl: { readonly module?: string | undefined }, packages: Readonly<ReadonlySet<string>> | undefined): boolean => packages === undefined || packages.has(packageOf(impl.module));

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

// The unnamed impls a module may find: in a linked program, those of every module linked, so one instance meets the same
// Impl in every module whatever it imports; else those of the modules it reaches through imports. Which of them an
// Instance sees is the packages' choice, not the imports'.
const reachableImpls = (environment: Scope): readonly ImplDefinition[] => {
  const impls: ImplDefinition[] = [];
  for (const module of environment.options.linked?.() ?? importedModules(environment)) { impls.push(...module.impls.values()); }
  return impls;
};

// An unnamed impl lives in the package that declares its cap or the head type of Self or of a cap argument, so the
// Packages an instance names find every impl that may meet it. A named impl, chosen by with, may live anywhere.
const orphanReason = (impl: Readonly<Pick<ImplDefinition, "name" | "module" | "instance">>): string | undefined => {
  if (impl.name !== undefined || (packagesOf(impl.instance)?.has(packageOf(impl.module)) ?? true)) { return undefined; }
  return `an unnamed impl belongs to the package that declares ${impl.instance.definition.name} or the head type of Self or of a cap argument; name it and choose it with with`;
};

export { inPackages, instancePackages, orphanReason, packagesOf, reachableImpls };

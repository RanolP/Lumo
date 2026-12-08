import type { CapabilityType, ImplDefinition, Resolution, Type, TypeInference, TypeParameter } from "#src/lumo/typing/types.ts";
import { fail, substitute, typeName } from "#src/lumo/typing/types.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";

interface Search {
  readonly impls: readonly ImplDefinition[];
  readonly allowed: readonly Type[];
  readonly equal: (left: Type, right: Type) => boolean;
  readonly loc: Loc;
}
// A call's requirements, checked once inference is complete; the call's instances receive the impls that meet those
// The enclosing function lacks.
interface Requirement {
  readonly required: readonly Type[];
  readonly allowed: readonly Type[];
  readonly environment: Scope;
  readonly loc: Loc;
  readonly instances: Resolution[];
}
interface Candidate { readonly impl: ImplDefinition; readonly bound: ReadonlyMap<TypeParameter, Type> }

// Resolution stops at this depth: an impl whose bounds grow without end, `impl[T: P[Option[T]]] T: P`, never resolves.
const depthLimit = 32;

const applied = (type: Type): { readonly definition: unknown; readonly arguments: readonly Type[] } | undefined => type.kind === "enum" || type.kind === "capability" ? type : undefined;

// Binds the impl's type parameters so that its instance equals the one required, if it can.
const match = (impl: ImplDefinition, instance: CapabilityType, equal: Search["equal"]): Candidate | undefined => {
  const free = new Set(impl.typeParameters);
  const bound = new Map<TypeParameter, Type>();
  const bind = (pattern: TypeParameter, target: Type): boolean => {
    const existing = bound.get(pattern);
    if (existing === undefined) { bound.set(pattern, target); }
    return existing === undefined || equal(existing, target);
  };
  const visit = (pattern: Type, target: Type): boolean => {
    if (pattern.kind === "parameter" && free.has(pattern)) { return bind(pattern, target); }
    const [left, right] = [applied(pattern), applied(target)];
    if (left !== undefined && right !== undefined) { return pattern.kind === target.kind && left.definition === right.definition && left.arguments.every((argument, index) => visit(argument, right.arguments[index])); }
    if (pattern.kind === "tuple" && target.kind === "tuple") { return pattern.elements.length === target.elements.length && pattern.elements.every((element, index) => visit(element, target.elements[index])); }
    return equal(substitute(pattern, bound), target);
  };
  return visit(impl.instance, instance) ? { impl, bound } : undefined;
};

// Only unnamed impls are candidates; a named impl is chosen by its name.
const candidates = (instance: CapabilityType, search: Readonly<Search>): readonly Candidate[] => search.impls.flatMap((impl) => {
  if (impl.name !== undefined || impl.instance.definition !== instance.definition) { return []; }
  const found = match(impl, instance, search.equal);
  return found === undefined ? [] : [found];
});

const chosen = (instance: CapabilityType, search: Readonly<Search>, active: readonly string[]): Candidate => {
  const key = typeName(instance);
  const found = candidates(instance, search);
  if (found.length > 1) { return fail(search.loc, `two impls implement {${key}}`); }
  if (active.includes(key) || active.length >= depthLimit) { return fail(search.loc, `the impl for {${active[0] ?? key}} requires itself`); }
  return found[0] ?? fail(search.loc, `call requires unnamed effect {${key}} in enclosing function, and no impl implements it`);
};

// The impl that meets a requirement, and how each of its own bounds is met: by the enclosing function or another impl.
const resolveInstance = (instance: CapabilityType, search: Readonly<Search>, active: readonly string[] = []): Resolution => {
  const { impl, bound } = chosen(instance, search, active);
  const typeArguments = impl.typeParameters.map((parameter) => bound.get(parameter) ?? fail(search.loc, `the impl for {${typeName(instance)}} leaves ${parameter.name} undetermined`));
  const requirements = impl.requirements.map((requirement): Resolution | undefined => {
    const needed = substitute(requirement, bound);
    if (search.allowed.some((candidate) => search.equal(needed, candidate))) { return undefined; }
    return needed.kind === "capability" ? resolveInstance(needed, search, [...active, typeName(instance)]) : fail(search.loc, "internal error: an impl requires a type");
  });
  return { impl, instance, typeArguments, requirements };
};

// A module sees its own impls, core's and those of the modules it imports directly.
const visibleImpls = (environment: Scope): readonly ImplDefinition[] => {
  const modules = new Set([environment, ...environment.imports.values(), ...environment.options.prelude === undefined ? [] : [environment.options.prelude]]);
  const impls = new Set<ImplDefinition>();
  for (const module of modules) { for (const impl of module.impls.values()) { impls.add(impl); } }
  return [...impls];
};

// The impls that meet a call's requirements. Every function requires the implicit caps without writing them, and the
// Enclosing function's own requirements come before any impl.
const requireEffects = ({ required, allowed, environment, loc }: Readonly<Omit<Requirement, "instances">>, inference: Readonly<InstanceType<typeof TypeInference>>): readonly Resolution[] => {
  const search = { impls: visibleImpls(environment), allowed, equal: (left: Type, right: Type): boolean => inference.equal(left, right), loc };
  const explicit = required.map((candidate) => inference.resolve(candidate)).filter((candidate) => candidate.kind !== "capability" || !candidate.definition.implicit);
  return explicit.filter((candidate) => !allowed.some((other) => inference.equal(candidate, other))).map((effect) => effect.kind === "capability" ? resolveInstance(effect, search) : fail(loc, `call requires unnamed effect {${typeName(effect)}} in enclosing function`));
};

export { requireEffects };
export type { Requirement };

import type { CapabilityType, ImplDefinition, IntegerType, Resolution, Type, TypeInference, TypeParameter } from "#src/lumo/typing/types.ts";
import { fail, substitute, typeName } from "#src/lumo/typing/types.ts";
import { inputs, outputs } from "#src/lumo/typing/associated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { applyBound } from "#src/lumo/typing/fit.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
type Called = Readonly<Omit<Requirement, "instances">>;

interface Search {
  readonly impls: readonly ImplDefinition[];
  readonly allowed: readonly Type[];
  readonly equal: (left: Type, right: Type) => boolean;
  readonly unify: (left: Type, right: Type) => void;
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

// Binds the impl's type parameters so that its instance equals the one required, if it can. Associated types are left out:
// The impl gives them, so two impls for one Self and one set of cap arguments conflict even when they give different ones.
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
  const wanted = inputs(instance);
  return inputs(impl.instance).every((argument, index) => visit(argument, wanted[index])) ? { impl, bound } : undefined;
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

// The enclosing function's instance with the same Self and cap arguments, which meets the requirement before any impl.
const enclosing = (needed: CapabilityType, search: Readonly<Search>): CapabilityType | undefined => search.allowed.find((candidate): candidate is CapabilityType => {
  if (candidate.kind !== "capability" || candidate.definition !== needed.definition) { return false; }
  const given = inputs(candidate);
  return inputs(needed).every((argument, index) => search.equal(argument, given[index]));
});

// The impl that meets a requirement, and how each of its own bounds is met: by the enclosing function or another impl. The
// Resolution's instance carries the associated types the impl gives.
const resolveInstance = (instance: CapabilityType, search: Readonly<Search>, active: readonly string[] = []): Resolution => {
  const { impl, bound: matched } = chosen(instance, search, active);
  const bound = new Map(matched);
  // A bound's associated types that the impl leaves to a hidden type parameter take what meets the bound.
  const take = (wanted: Type, given: Type): void => {
    if (wanted.kind === "parameter" && impl.typeParameters.includes(wanted) && !bound.has(wanted)) { bound.set(wanted, given); }
    else { search.unify(substitute(wanted, bound), given); }
  };
  const requirements = impl.requirements.map((requirement): Resolution | undefined => {
    const needed = substitute(requirement, bound);
    if (needed.kind !== "capability") { return fail(search.loc, "internal error: an impl requires a type"); }
    const given = enclosing(needed, search);
    const resolution = given === undefined ? resolveInstance(needed, search, [...active, typeName(instance)]) : undefined;
    const supplied = outputs(given ?? resolution?.instance ?? needed);
    for (const [index, wanted] of outputs(needed).entries()) { take(wanted, supplied[index]); }
    return resolution;
  });
  const typeArguments = impl.typeParameters.map((parameter) => bound.get(parameter) ?? fail(search.loc, `the impl for {${typeName(instance)}} leaves ${parameter.name} undetermined`));
  const given = substitute(impl.instance, bound);
  return { impl, instance: given.kind === "capability" ? given : instance, typeArguments, requirements };
};

// A module sees its own impls, core's and those of the modules it imports directly.
const visibleImpls = (environment: Scope): readonly ImplDefinition[] => {
  const modules = new Set([environment, ...environment.imports.values(), ...environment.options.prelude === undefined ? [] : [environment.options.prelude]]);
  const impls = new Set<ImplDefinition>();
  for (const module of modules) { for (const impl of module.impls.values()) { impls.add(impl); } }
  return [...impls];
};

const searchFor = ({ allowed, environment, loc }: Called, inference: Inference): Search => ({
  impls: visibleImpls(environment), allowed, loc,
  equal: (left, right): boolean => inference.equal(left, right),
  unify: (left, right): void => { inference.unify(left, right, loc); },
});
// Meets one required instance, and makes its associated types those of what meets it.
const meet = (effect: CapabilityType, search: Readonly<Search>): Resolution | undefined => {
  const given = enclosing(effect, search);
  const resolution = given === undefined ? resolveInstance(effect, search) : undefined;
  const supplied = outputs(given ?? resolution?.instance ?? effect);
  for (const [index, wanted] of outputs(effect).entries()) { search.unify(wanted, supplied[index]); }
  return resolution;
};
// The impls that meet a call's requirements. Every function requires the implicit caps without writing them, and the
// Enclosing function's own requirements come before any impl.
const requireEffects = (requirement: Called, inference: Inference): readonly Resolution[] => {
  const search = searchFor(requirement, inference);
  const explicit = requirement.required.map((candidate) => inference.resolve(candidate)).filter((candidate) => candidate.kind !== "capability" || !candidate.definition.implicit);
  return explicit.flatMap((effect) => {
    if (effect.kind === "capability") { return meet(effect, search) ?? []; }
    return requirement.allowed.some((other) => inference.equal(effect, other)) ? [] : fail(requirement.loc, `call requires unnamed effect {${typeName(effect)}} in enclosing function`);
  });
};

// Advances one requirement: once its cap arguments are known, its associated types come from what meets it; until then,
// The one bound or impl that can meet it fixes them. Reports whether it fixed anything.
const advance = (effect: Type, search: Readonly<Search>, inference: Inference): boolean => {
  const resolved = inference.resolve(effect);
  if (resolved.kind !== "capability" || resolved.definition.implicit) { return false; }
  if (!inputs(resolved).every((argument) => inference.settled(argument))) { return applyBound(resolved, search, inference); }
  if (outputs(resolved).every((argument) => inference.settled(argument))) { return false; }
  meet(resolved, search);
  return true;
};
// Requirements fix each other's types, so this repeats until none fixes anything more.
const settle = (requirements: readonly Called[], inference: Inference): void => {
  const pending = requirements.flatMap((requirement) => requirement.required.map((effect) => ({ effect, search: searchFor(requirement, inference) })));
  for (let progress = true; progress;) {
    progress = false;
    for (const { effect, search } of pending) { progress = advance(effect, search, inference) || progress; }
  }
};

// Completes inference and meets every call's requirements. Bounds and impls fix types before integer literals take their
// Default type, as in Rust, and again after, for the requirements a defaulted literal made known.
const resolveRequirements = (requirements: readonly Called[], inference: Inference, defaultInteger: IntegerType): readonly (readonly Resolution[])[] => {
  settle(requirements, inference);
  inference.defaultLiterals(defaultInteger);
  settle(requirements, inference);
  inference.complete();
  return requirements.map((requirement) => requireEffects(requirement, inference));
};

export { resolveRequirements, visibleImpls };
export type { Requirement };

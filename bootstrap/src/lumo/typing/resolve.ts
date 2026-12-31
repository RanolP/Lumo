import type { CapabilityType, ImplDefinition, IntegerType, Resolution, Type, TypeInference, TypeParameter } from "#src/lumo/typing/types.ts";
import { fail, substitute, typeName } from "#src/lumo/typing/types.ts";
import { inPackages, packagesOf, reachableImpls, reachableViews, visibleModules } from "#src/lumo/typing/impl-packages.ts";
import { inputs, outputs } from "#src/lumo/typing/associated.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Scope } from "#src/lumo/typing/environment.ts";
import { applyBound } from "#src/lumo/typing/fit.ts";
import { conversionHint } from "#src/lumo/typing/conversion-hint.ts";
import { withSupers } from "#src/lumo/typing/supers.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
type Called = Readonly<Omit<Requirement, "instances">>;

interface Search {
  readonly impls: readonly ImplDefinition[];
  readonly views: () => readonly ImplDefinition[];
  readonly allowed: readonly Type[];
  readonly chosen: readonly Around[];
  readonly resolve: (type: Type) => Type;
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
  // The withs around the call, innermost first.
  readonly chosen: readonly Around[];
  // The named impl a with, or a call in a condition, chose for a required instance, which resolves only to that impl.
  readonly named?: readonly (ImplDefinition | undefined)[];
  // The type arguments a with fixed for an impl that may abort, from its scope's type, before the impl meets the instance.
  readonly preset?: readonly (Readonly<ReadonlyMap<TypeParameter, Type>> | undefined)[];
  // Set on a call in a condition, which must say which impl meets an instance that more than one can.
  readonly condition?: true;
  // The required instances a call named an impl or bound for.
  readonly explicit?: readonly boolean[];
}
// A with around a call: the instances it chose impls for, and those impls. Inherited by a closure made in its scope, it
// Is a choice the closure holds rather than the with's handler, which does not outlive the with.
// A fn or closure written around the call is one too: `received` are the instances its own caller hands it.
type Around = Pick<Requirement, "required" | "named"> & { readonly inherited?: true; readonly received?: true };
interface Candidate { readonly impl: ImplDefinition; readonly bound: ReadonlyMap<TypeParameter, Type> }
// The instances being resolved around a requirement, and the impl a with named for it.
interface Path { readonly active: readonly string[]; readonly named?: ImplDefinition; readonly preset?: Readonly<ReadonlyMap<TypeParameter, Type>> }
interface Provided { readonly given?: CapabilityType; readonly resolution?: Resolution }
// An instance around a requirement that meets it, itself or by a view of it, at the view's instance.
interface Held { readonly given: CapabilityType; readonly view?: { readonly impl: ImplDefinition; readonly instance: CapabilityType } }
// One a with around chose an impl for: the with's handler, or for a closure, its named impl and the withs outside it.
type Picked = Held & { readonly impl?: ImplDefinition; readonly outside?: readonly Around[] };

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

// Only unnamed impls are candidates, those the packages of the cap and of the instance's head types declare; a named impl
// Is chosen by its name.
const candidates = (instance: CapabilityType, search: Readonly<Search>): readonly Candidate[] => {
  const packages = packagesOf(instance);
  return search.impls.flatMap((impl) => {
    if (impl.name !== undefined || impl.instance.definition !== instance.definition || !inPackages(impl, packages)) { return []; }
    const found = match(impl, instance, search.equal);
    return found === undefined ? [] : [found];
  });
};

// One impl is more specific than another when its instance is a substitution instance of the other's and not the
// Reverse; only the shape of Self and the cap arguments counts, never the bounds.
const moreSpecific = (specific: ImplDefinition, general: ImplDefinition, equal: Search["equal"]): boolean => match(general, specific.instance, equal) !== undefined && match(specific, general.instance, equal) === undefined;
// Of several impls that match, the one more specific than every other.
const mostSpecific = (found: readonly Pick<Candidate, "impl">[], equal: Search["equal"]): number => found.findIndex((candidate) => found.every((other) => other === candidate || moreSpecific(candidate.impl, other.impl, equal)));

const chosen = (instance: CapabilityType, search: Readonly<Search>, active: readonly string[]): Candidate => {
  const key = typeName(instance);
  const found = candidates(instance, search);
  // The spec leaves an instance with type parameters to the enclosing function's inferred requirements (lumo.typ, 구현 찾기);
  // Until effect inference lands, it keeps the impl that matches it now, even when a more specific impl may match later.
  const index = found.length > 1 ? mostSpecific(found, search.equal) : 0;
  if (index === -1) { return fail(search.loc, `two impls implement {${key}}, and neither is more specific than the other`); }
  if (active.includes(key) || active.length >= depthLimit) { return fail(search.loc, `the impl for {${active[0] ?? key}} requires itself`); }
  return found.at(index) ?? fail(search.loc, `call requires unnamed effect {${key}} in enclosing function, and no impl implements it${conversionHint(instance, search.impls)}`);
};

const sameInstance = (candidate: CapabilityType, needed: CapabilityType, equal: Search["equal"]): boolean => {
  if (candidate.definition !== needed.definition) { return false; }
  const given = inputs(candidate);
  return inputs(needed).every((argument, index) => equal(argument, given[index]));
};
// Whether a view is of the instance's cap, which its one requirement names.
const ofInstance = ({ requirements: [own] }: ImplDefinition, given: CapabilityType): boolean => own.kind === "capability" && own.definition === given.definition;
// How a requirement is met by an instance around it: by the instance itself, or by the view of it that is the one needed.
const heldBy = (given: Type, needed: CapabilityType, { views, equal }: Pick<Search, "views" | "equal">): Held | undefined => {
  if (given.kind !== "capability") { return undefined; }
  if (sameInstance(given, needed, equal)) { return { given }; }
  if (given.definition.supers.length === 0) { return undefined; }
  const seen = views().flatMap((impl): readonly Held[] => {
    const instance = ofInstance(impl, given) ? substitute(impl.instance, new Map(impl.typeParameters.map((parameter, index) => [parameter, given.arguments[index]]))) : undefined;
    return instance?.kind === "capability" && sameInstance(instance, needed, equal) ? [{ given, view: { impl, instance } }] : [];
  });
  return seen.at(0);
};
// The instance among those a function received that meets the requirement. All it received is one layer, so two instances
// That both meet it are an error, however each does.
const receivedOne = (needed: CapabilityType, received: readonly Type[], search: Readonly<Search>): Held | undefined => {
  const found: Held[] = [];
  for (const candidate of received) {
    const held = heldBy(search.resolve(candidate), needed, search);
    if (held !== undefined && !found.some(({ given }) => search.equal(given, held.given))) { found.push(held); }
  }
  if (found.length > 1) { return fail(search.loc, `{${typeName(needed)}} could be ${found.map(({ given }) => `{${typeName(given)}}`).join(" or ")}'s; perform it by the cap's name`); }
  return found.at(0);
};
// What the enclosing function received meets a requirement before any unnamed impl.
const enclosing = (needed: CapabilityType, search: Readonly<Search>): Held | undefined => receivedOne(needed, search.allowed, search);
// The innermost with that chose an impl for the instance, or for one that holds it, meets it before the enclosing function
// And the unnamed impls; a fn written inside it takes what its caller hands it first.
const picked = (needed: CapabilityType, search: Readonly<Search>): Picked | undefined => {
  for (const [position, { required, named = [], inherited, received }] of search.chosen.entries()) {
    const met = received === true ? [receivedOne(needed, required, search)] : required.map((candidate) => heldBy(search.resolve(candidate), needed, search));
    const index = met.findIndex((held) => held !== undefined);
    const [held, impl] = [met.at(index), named.at(index)];
    // A closure rebuilds a named impl that does not abort; one that may abort, or one written in the with, it takes from
    // The with, which is its abort boundary.
    const rebuilt = inherited === true && impl?.abort === undefined && impl?.inline === undefined;
    if (held !== undefined && received === true) { return held; }
    if (held !== undefined && impl !== undefined) { return { ...held, impl, ...rebuilt ? { outside: search.chosen.slice(position + 1) } : {} }; }
  }
  return undefined;
};
// The impl a with named, bound so that its instance is the one written, or else the one unnamed impl that matches.
const candidateFor = (needed: CapabilityType, search: Readonly<Search>, { active, named }: Path): Candidate => {
  if (named === undefined) { return chosen(needed, search, active); }
  const found = named.instance.definition === needed.definition ? match(named, needed, search.equal) : undefined;
  return found ?? fail(search.loc, `impl ${named.name ?? named.global} implements {${typeName(named.instance)}}, not {${typeName(needed)}}`);
};
// A bound's associated types that the impl leaves to a hidden type parameter take what meets the bound.
const takeOutputs = (needed: CapabilityType, given: CapabilityType, { impl, bound, search }: { readonly impl: ImplDefinition; readonly bound: Readonly<Map<TypeParameter, Type>>; readonly search: Readonly<Search> }): void => {
  const supplied = outputs(given);
  for (const [index, wanted] of outputs(needed).entries()) {
    if (wanted.kind === "parameter" && impl.typeParameters.includes(wanted) && !bound.has(wanted)) { bound.set(wanted, supplied[index]); }
    else { search.unify(substitute(wanted, bound), supplied[index]); }
  }
};
// What meets a required instance: the innermost with that chose an impl for it, the enclosing function's instance, or an
// Unnamed impl, whose own bounds are met the same way. Resolving a with's binding names the impl and skips the first two;
// Its bounds are met around the with. The resolution's instance carries the associated types the impl gives.
// What gives an instance around a requirement: the with whose impl was chosen for it, or the enclosing function.
const holderOf = ({ given, impl }: Picked): Provided => impl === undefined ? { given } : { resolution: { impl, instance: given, typeArguments: [], requirements: [], chosen: true } };
// An instance around the requirement, seen as the one needed.
const seenAs = ({ given, view }: Held, holder: Provided): Provided => view === undefined ? holder : { resolution: { impl: view.impl, instance: view.instance, typeArguments: given.arguments, requirements: [holder.resolution] } };
// The impl's parameters as matching bound them, and those a with fixed for an impl that may abort: a parameter matching
// Left unbound takes the with's type, and one it bound must agree with it.
const presetBound = (matched: Readonly<Candidate["bound"]>, preset: Path["preset"], search: Readonly<Search>): Map<TypeParameter, Type> => {
  const bound = new Map(matched);
  for (const [parameter, type] of preset ?? []) {
    const known = bound.get(parameter);
    if (known === undefined) { bound.set(parameter, search.resolve(type)); } else { search.unify(known, type); }
  }
  return bound;
};
// A closure builds the impl a with around it named, with that impl's bounds met by the withs outside it, as at the with.
const provide = (needed: CapabilityType, search: Readonly<Search>, path: Path): Provided => {
  const around: Picked | undefined = path.named === undefined ? picked(needed, search) ?? enclosing(needed, search) : undefined;
  if (around !== undefined) { return seenAs(around, around.outside === undefined ? holderOf(around) : provide(around.given, { ...search, chosen: around.outside }, { active: [], named: around.impl })); }
  const { impl, bound: matched } = candidateFor(needed, search, path);
  const bound = presetBound(matched, path.preset, search);
  const requirements = impl.requirements.map((requirement): Resolution | undefined => {
    const nested = substitute(requirement, bound);
    if (nested.kind !== "capability") { return fail(search.loc, "internal error: an impl requires a type"); }
    const met = provide(nested, search, { active: path.named === undefined ? [...path.active, typeName(needed)] : [] });
    takeOutputs(nested, met.given ?? met.resolution?.instance ?? nested, { impl, bound, search });
    return met.resolution;
  });
  const typeArguments = impl.typeParameters.map((parameter) => bound.get(parameter) ?? fail(search.loc, `the impl for {${typeName(needed)}} leaves ${parameter.name} undetermined`));
  const instance = substitute(impl.instance, bound);
  return { resolution: { impl, instance: instance.kind === "capability" ? instance : needed, typeArguments, requirements } };
};

const searchFor = ({ allowed, environment, loc, chosen: around }: Called, inference: Inference): Search => ({
  impls: reachableImpls(environment), views: (): readonly ImplDefinition[] => reachableViews(environment), allowed, loc, chosen: around,
  resolve: (type): Type => inference.resolve(type),
  equal: (left, right): boolean => inference.equal(left, right),
  unify: (left, right): void => { inference.unify(left, right, loc); },
});
// Meets one required instance, by the impl a with named for it if any, and makes its associated types those of what meets it.
const meet = (effect: CapabilityType, search: Readonly<Search>, chosenImpl: Pick<Path, "named" | "preset"> = {}): Resolution | undefined => {
  const { given, resolution } = provide(effect, search, { active: [], ...chosenImpl });
  const supplied = outputs(given ?? resolution?.instance ?? effect);
  for (const [index, wanted] of outputs(effect).entries()) { search.unify(wanted, supplied[index]); }
  return resolution;
};
// Whether a named impl could meet an instance, its bounds included, had a with chosen it.
const possible = (effect: CapabilityType, impl: ImplDefinition, search: Readonly<Search>): boolean => {
  try {
    provide(effect, search, { active: [], named: impl });
    return true;
  } catch (error) {
    if (error instanceof LumoSyntaxError) { return false; }
    throw error;
  }
};
// The visible named impls that could meet an instance in place of what meets it unnamed.
const namedRivals = (effect: CapabilityType, search: Readonly<Search>, environment: Scope): readonly ImplDefinition[] => {
  const impls = new Set<ImplDefinition>();
  for (const module of visibleModules(environment)) { for (const impl of module.impls.values()) { impls.add(impl); } }
  return [...impls].filter((impl) => impl.name !== undefined && impl.abort === undefined && impl.instance.definition === effect.definition && match(impl, effect, search.equal) !== undefined && possible(effect, impl, search));
};
// A condition says what it says by the impls its calls use, so a type's instance that both what an ordinary call would
// Take and a visible named impl can meet is written in {…}. A cap without Self is an effect, which a with handles.
const unambiguous = (effect: CapabilityType, search: Readonly<Search>, environment: Scope): void => {
  if (effect.definition.typeParameters[0]?.name !== "Self" || picked(effect, search) !== undefined) { return; }
  const rivals = namedRivals(effect, search, environment);
  if (rivals.length === 0) { return; }
  const ordinary = enclosing(effect, search) === undefined ? "the unnamed impl" : "the enclosing bound";
  fail(search.loc, `more than one impl can meet {${typeName(effect)}} in a condition: ${ordinary}, ${rivals.map((impl) => impl.name).join(", ")}; write which in {…}`);
};
// The impls that meet a call's requirements. Every function requires the implicit caps without writing them; the withs
// Around the call come first, then the enclosing function's own requirements, then the unnamed impls.
const requireEffects = (requirement: Called, inference: Inference): readonly Resolution[] => {
  const search = searchFor(requirement, inference);
  return requirement.required.flatMap((candidate, index) => {
    const effect = inference.resolve(candidate);
    if (effect.kind === "capability") {
      const named = requirement.named?.[index];
      if (effect.definition.implicit && named === undefined) { return []; }
      const resolution = meet(effect, search, { named, preset: requirement.preset?.[index] });
      if (requirement.condition === true && requirement.explicit?.[index] !== true) { unambiguous(effect, search, requirement.environment); }
      return resolution ?? [];
    }
    return requirement.allowed.some((other) => inference.equal(effect, other)) ? [] : fail(requirement.loc, `call requires unnamed effect {${typeName(effect)}} in enclosing function`);
  });
};

// Advances one requirement: once its cap arguments are known, its associated types come from what meets it; until then,
// The one bound or impl that can meet it fixes them. Reports whether it fixed anything.
const advance = ({ effect, search, named, preset }: { readonly effect: Type; readonly search: Readonly<Search> } & Pick<Path, "named" | "preset">, inference: Inference): boolean => {
  const resolved = inference.resolve(effect);
  if (resolved.kind !== "capability" || resolved.definition.implicit && named === undefined) { return false; }
  // The instances the withs around chose for fit as the enclosing function's bounds do.
  if (!inputs(resolved).every((argument) => inference.settled(argument))) { return applyBound(resolved, { ...search, allowed: withSupers([...search.chosen.flatMap((around) => around.required), ...search.allowed]) }, inference); }
  if (outputs(resolved).every((argument) => inference.settled(argument))) { return false; }
  meet(resolved, search, { named, preset });
  return true;
};
// Requirements fix each other's types, so this repeats until none fixes anything more.
const settle = (requirements: readonly Called[], inference: Inference): void => {
  const pending = requirements.flatMap((requirement) => requirement.required.map((effect, index) => ({ effect, search: searchFor(requirement, inference), named: requirement.named?.[index], preset: requirement.preset?.[index] })));
  for (let progress = true; progress;) {
    progress = false;
    for (const step of pending) { progress = advance(step, inference) || progress; }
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

// The scope of a fn written in another: what its own caller hands it is nearer than the withs around it.
const receiving = (received: readonly Type[], { effects, chosen: around = [] }: { readonly effects: readonly Type[]; readonly chosen?: readonly Around[] }): { readonly effects: readonly Type[]; readonly chosen: readonly Around[] } => ({ effects: [...received, ...effects], chosen: received.length === 0 ? around : [{ required: received, received: true }, ...around] });

export { receiving, resolveRequirements, settle };
export type { Requirement };

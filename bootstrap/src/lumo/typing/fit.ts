import type { CapabilityType, ImplDefinition, Type, TypeInference, TypeParameter } from "#src/lumo/typing/types.ts";
import { inPackages, packagesOf } from "#src/lumo/typing/impl-packages.ts";
import { parametersIn, substitute } from "#src/lumo/typing/types.ts";
import { inputs } from "#src/lumo/typing/associated.ts";

type Inference = Readonly<InstanceType<typeof TypeInference>>;
// An unfixed part of the required instance and the type a candidate gives it.
type Fixes = readonly (readonly [Type, Type])[];
interface Candidates { readonly allowed: readonly Type[]; readonly impls: readonly ImplDefinition[] }
interface Context {
  readonly free: Readonly<Set<TypeParameter>>;
  readonly inference: Inference;
  readonly fix: (variable: Type, type: Type) => void;
  readonly bind?: (parameter: TypeParameter, type: Type) => void;
}

// An unfixed part fits any type it may become, and the candidate fixes it when that type is the candidate's own.
const fitVariable = (pattern: Type, variable: Type, context: Readonly<Context>): boolean => {
  if (!context.inference.accepts(variable, pattern)) { return false; }
  if (!parametersIn(pattern).some((parameter) => context.free.has(parameter))) { context.fix(variable, pattern); }
  return true;
};

// The parts of two types of one shape, or undefined when their shapes differ.
const pairedParts = (pattern: Type, target: Type): Fixes | undefined => {
  if ((pattern.kind === "enum" || pattern.kind === "capability") && target.kind === pattern.kind && pattern.definition === target.definition) { return pattern.arguments.map((argument, index) => [argument, target.arguments[index]] as const); }
  if (pattern.kind === "tuple" && target.kind === "tuple" && pattern.elements.length === target.elements.length) { return pattern.elements.map((element, index) => [element, target.elements[index]] as const); }
  return undefined;
};

// Whether a candidate's instance argument can be the required one, collecting the unfixed parts it would fix. The
// Candidate's own type parameters fit anything and fix nothing.
const fit = (pattern: Type, target: Type, context: Readonly<Context>): boolean => {
  const { inference } = context;
  const resolved = inference.resolve(target);
  if (pattern.kind === "parameter" && context.free.has(pattern)) {
    if (inference.settled(resolved)) { context.bind?.(pattern, resolved); }
    return true;
  }
  if (resolved.kind === "parameter" && !inference.settled(resolved)) { return fitVariable(pattern, resolved, context); }
  const parts = pairedParts(pattern, resolved);
  return parts === undefined ? inference.equal(pattern, resolved) : parts.every(([part, other]) => fit(part, other, context));
};

// The first pass only binds the candidate's parameters; the second fixes.
const ignore = (): void => {
  // Nothing to fix yet.
};
// A candidate's own parameter that one argument fixes holds in its others too: `Result[T, E]: Capturable[T]` meeting
// Capturable[Result[?, ?], i8] fixes the Result's T to i8. So the parameters known arguments bind are put in first.
const fitted = (candidate: CapabilityType, wanted: CapabilityType, { free, inference }: Readonly<Omit<Context, "fix" | "bind">>): readonly Fixes[] => {
  const targets = inputs(wanted);
  const bound = new Map<TypeParameter, Type>();
  const bind = (parameter: TypeParameter, type: Type): void => { if (!bound.has(parameter)) { bound.set(parameter, type); } };
  if (candidate.definition !== wanted.definition || !inputs(candidate).every((argument, index) => fit(argument, targets[index], { free, inference, fix: ignore, bind }))) { return []; }
  const pattern = bound.size === 0 ? candidate : substitute(candidate, bound);
  const rest = new Set([...free].filter((parameter) => !bound.has(parameter)));
  const fixes: (readonly [Type, Type])[] = [];
  const fits = pattern.kind === "capability" && inputs(pattern).every((argument, index) => fit(argument, targets[index], { free: rest, inference, fix: (variable, type) => { fixes.push([variable, type]); } }));
  return fits ? [fixes] : [];
};

// What could meet a requirement whose arguments are not all known: the enclosing function's bounds, and only when none
// Fits, the unnamed impls.
const candidates = (wanted: CapabilityType, { allowed, impls }: Readonly<Candidates>, inference: Inference): readonly Fixes[] => {
  const bounds = allowed.flatMap((bound) => bound.kind === "capability" ? fitted(bound, wanted, { free: new Set(), inference }) : []);
  if (bounds.length > 0) { return bounds; }
  // A part not yet known may become a type of any package, whose impls the instance would then see.
  const packages = packagesOf(wanted, (part) => { const resolved = inference.resolve(part); return resolved.kind === "parameter" && !inference.settled(resolved); });
  return impls.flatMap((impl) => impl.name === undefined && inPackages(impl, packages) ? fitted(impl.instance, wanted, { free: new Set(impl.typeParameters), inference }) : []);
};

// Fixes the unknown arguments of a requirement from the one bound or impl that can meet it, before integer literals take
// Their default type: with `T: Plus[i64]`, the 10 in `Plus.plus(x, 10)` is an i64. Several candidates fix nothing.
const applyBound = (wanted: CapabilityType, search: Readonly<Candidates> & { readonly unify: (left: Type, right: Type) => void }, inference: Inference): boolean => {
  const found = candidates(wanted, search, inference);
  if (found.length !== 1) { return false; }
  for (const [variable, type] of found[0]) { search.unify(variable, type); }
  return found[0].length > 0;
};

export { applyBound };

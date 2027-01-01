import type { Capture, Cases, Comput, Loc, Type, Value } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { TypedComput, TypedValue } from "#src/typing/typed.ts";
import { captureId, capturesOf, distinctCaptures, requireAssignable } from "#src/types/equivalence.ts";
import { changed, made } from "#src/syntax.ts";
import { childTypes, mapChildTypes } from "#src/types/substitute.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { TypeScope } from "#src/types/validate.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { element } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";

// An elaborated term, with what it needs from the effect set of the function or thunk around it.
interface Elaborated<Term> {
  readonly term: Term;
  readonly demand: EffectDemand;
}

type ElaboratedComput = Elaborated<TypedComput>;

// Where a value is elaborated: its context and the type expected there, if any.
interface ValueSite {
  readonly context: CheckContext;
  readonly hint: Type | undefined;
}

// The join points whose tail position a computation is in, so a jump may name them. Tail position is measured from the with
// That binds the join: a let's value, a call, a thunk or fn body and a handler clause leave it, so they start from none.
type Tail = Readonly<ReadonlySet<string>>;
const notTail: Tail = new Set();

// Where a computation is elaborated; a jump is allowed only in the tail position of its join.
interface Site extends ValueSite {
  readonly tail: Tail;
}

// The two sorts recurse into each other; every rule receives both through this, instead of naming functions defined later.
interface Checker {
  readonly environment: Environment;
  readonly value: (value: Value, site: ValueSite) => Elaborated<TypedValue>;
  readonly comput: (comput: Comput, site: Site) => ElaboratedComput;
}

// The arguments of an application, checked against the parameter types at the application.
interface Application {
  readonly context: CheckContext;
  readonly parameters: readonly Type[];
  readonly loc: Loc;
}

type Of<Kind extends Comput["kind"]> = Extract<Comput, { readonly kind: Kind }>;

type FunctionType = Extract<Type, { readonly kind: "function" }>;

type ValueOf<Kind extends Value["kind"]> = Extract<Value, { readonly kind: Kind }>;

type ComputRules = Cases<Comput, (site: Site, checker: Checker) => ElaboratedComput>;

type ComputRule<Kind extends Comput["kind"]> = ComputRules[Kind];

type ValueRules = Cases<Value, (site: ValueSite, checker: Checker) => Elaborated<TypedValue>>;

// Bidirectional check: the hint has already steered elaboration; a mismatch is reported at the term itself.
const checked = <Term extends TypedValue | TypedComput>(environment: Environment, term: Term, type: Type): Term => {
  requireAssignable(environment.aliases, term, type);
  return term;
};

const collect = <Term>(items: readonly Elaborated<Term>[]): Elaborated<readonly Term[]> => ({
  term: items.map(({ term }) => term),
  demand: combineDemands(items.map(({ demand }) => demand)),
});

// A type written in a term may name the term's type variables, capability variables and local values.
const typeScope = (environment: Environment, context: CheckContext): TypeScope => ({
  aliases: environment.aliases,
  capabilities: environment.capabilities,
  variables: context.types,
  values: new Set([...context.values].flatMap(([name, type]: readonly [string, Type]) => type === context.globals.get(name) ? [] : [name])),
  capabilityVariables: new Set(context.capabilities.keys()),
  erased: context.erased,
});

// A computation parameter receives a thunk made where the argument was written.
const argumentType = (aliases: Aliases, parameter: Type): Type => isComputation(aliases, parameter) ? made({ kind: "thunk", aborts: false, effects: [], computation: parameter, captures: [] }) : parameter;

const elaborateArguments = (values: readonly Value[], application: Application, checker: Checker): Elaborated<readonly TypedValue[]> => collect(values.map((value, index) => checker.value(value, { context: application.context, hint: argumentType(checker.environment.aliases, element(application.parameters, index, application.loc)) })));

// Each argument against its parameter, which a call has put at what the argument holds when it writes no captures.
const checkArguments = (environment: Environment, values: readonly TypedValue[], application: Pick<Application, "loc" | "parameters">): void => {
  for (const [index, value] of values.entries()) {requireAssignable(environment.aliases, value, argumentType(environment.aliases, element(application.parameters, index, application.loc)));}
};

type ValueScene = Pick<CheckContext, "aliases" | "capabilities" | "globals" | "values">;

// The local value a capture names, if it names one: a capability variable keeps its name, as names never collide
// (ltir.typ, capture 집합), and a function type's own parameters stay bound inside it.
const namedValue = (capture: Capture, scene: ValueScene, bound: Readonly<ReadonlySet<string>>): Type | undefined => {
  if (capture.kind !== "variable" || capture.args !== undefined || bound.has(capture.name) || scene.capabilities.has(captureId(scene.aliases, capture))) {return undefined;}
  const type = scene.values.get(capture.name);
  return type === undefined || type === scene.globals.get(capture.name) ? undefined : type;
};

const boundInside = (type: Type, bound: Readonly<ReadonlySet<string>>): Readonly<ReadonlySet<string>> => type.kind === "function" ? new Set([...bound, ...type.parameters.flatMap(({ name }) => name === undefined ? [] : [name])]) : bound;

// Whether a capture in the type names a local value, so most written types, which name none, are kept as they are.
const namesValue = (type: Type, scene: ValueScene, bound: Readonly<ReadonlySet<string>>): boolean => {
  const inside = boundInside(type, bound);
  return ("captures" in type && (type.captures ?? []).some((capture) => namedValue(capture, scene, bound) !== undefined)) || childTypes(type).some((child) => namesValue(child, scene, inside));
};

const resolvedIn = (type: Type, scene: ValueScene, bound: Readonly<ReadonlySet<string>>): Type => {
  if (!namesValue(type, scene, bound)) {return type;}
  const inside = boundInside(type, bound);
  const inner = mapChildTypes(type, (child) => resolvedIn(child, scene, inside));
  if (!("captures" in inner) || inner.captures === undefined || !inner.captures.some((capture) => namedValue(capture, scene, bound) !== undefined)) {return inner;}
  return changed(inner, { captures: distinctCaptures(scene.aliases, inner.captures.flatMap((capture) => {
    const value = namedValue(capture, scene, bound);
    return value === undefined ? [capture] : capturesOf(scene.aliases, value);
  })) });
};

/**
 * A type written in a term, where each local value a capture names stands for what that value holds: a parameter its
 * Call scope, a let or a pattern binding the captures of its type.
 * @param {ValueScene} scene The values and capability variables in scope.
 * @param {Type} type The written type.
 * @returns {Type} The type the checker compares.
 */
const resolvedType = (scene: ValueScene, type: Type): Type => resolvedIn(type, scene, new Set());

export type { Checker, ComputRule, ComputRules, Elaborated, ElaboratedComput, FunctionType, Of, Site, Tail, ValueOf, ValueRules, ValueSite };
export { checkArguments, checked, collect, elaborateArguments, notTail, resolvedType, typeScope };

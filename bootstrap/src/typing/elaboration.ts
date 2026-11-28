import type { Cases, Comput, Loc, Type, Value } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { TypedComput, TypedValue } from "#src/typing/typed.ts";
import { availableEffects, instantiateEffectRows } from "#src/effects/row.ts";
import { isComputation, normalize } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { TypeScope } from "#src/types/validate.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { element } from "#src/diagnostic.ts";
import { requireAssignable } from "#src/types/equivalence.ts";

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

// Where a computation is elaborated; a jump is allowed only in tail position.
interface Site extends ValueSite {
  readonly tail: boolean;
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

// A type written in a term may name the term's type variables and capability variables.
const typeScope = (environment: Environment, context: CheckContext): TypeScope => ({
  aliases: environment.aliases,
  capabilities: environment.capabilities,
  variables: context.types,
  capabilityVariables: new Set(context.capabilities.keys()),
  erased: context.erased,
});

// A function type with each effect row replaced by the effects available at the application.
const atAvailableEffects = (environment: Environment, type: FunctionType, application: Pick<Application, "context" | "loc">): FunctionType => {
  const instantiated = normalize(environment.aliases, instantiateEffectRows(environment.aliases, type, availableEffects(application.context, application.loc)));
  if (instantiated.kind !== "function") {throw new Error("internal error: effect-row substitution changed a function type");}
  return instantiated;
};

// A computation parameter receives a thunk made where the argument was written.
const argumentType = (aliases: Aliases, parameter: Type): Type => isComputation(aliases, parameter) ? { kind: "thunk", effects: [], computation: parameter, captures: [], loc: parameter.loc } : parameter;

const elaborateArguments = (values: readonly Value[], application: Application, checker: Checker): Elaborated<readonly TypedValue[]> => collect(values.map((value, index) => checker.value(value, { context: application.context, hint: argumentType(checker.environment.aliases, element(application.parameters, index, application.loc)) })));

// A thunk parameter with no written capture set takes a thunk with any captures; the callee holds it imprisoned in its call scope.
const checkArguments = (environment: Environment, values: readonly TypedValue[], application: Pick<Application, "loc" | "parameters">): void => {
  for (const [index, value] of values.entries()) {
    const expected = argumentType(environment.aliases, element(application.parameters, index, application.loc));
    const target = normalize(environment.aliases, expected);
    const found = normalize(environment.aliases, value.type);
    requireAssignable(environment.aliases, target.kind === "thunk" && target.captures.length === 0 && found.kind === "thunk" ? { ...value, type: { ...found, captures: [] } } : value, expected);
  }
};

export type { Checker, ComputRule, ComputRules, Elaborated, ElaboratedComput, FunctionType, Of, Site, ValueOf, ValueRules, ValueSite };
export { atAvailableEffects, checkArguments, checked, collect, elaborateArguments, typeScope };

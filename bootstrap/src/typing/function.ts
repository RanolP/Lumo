import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { ComputRule, Of } from "#src/typing/elaboration.ts";
import { allocators, noDemand } from "#src/effects/demand.ts";
import { captureKey, capturesOf, isScope } from "#src/types/equivalence.ts";
import { computationParameters, receivedValues } from "#src/typing/parameters.ts";
import { outerVariables, requirementVariables } from "#src/effects/variables.ts";
import { validateEffectSet, validateType, validateTypeParameters } from "#src/types/validate.ts";
import type { FunctionShape } from "#src/typing/function-body.ts";
import { elaborateFunctionBody } from "#src/typing/function-body.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";

// The type variables a signature or body may name, and those among them with no runtime form.
interface TypeVariables {
  readonly captureVariables?: Readonly<ReadonlySet<string>>;
  readonly variables: Readonly<ReadonlySet<string>>;
  readonly erased: Readonly<ReadonlySet<string>>;
  // The enclosing capability variables a thunk-local function captures, which its result's capture sets may name.
  readonly enclosing?: readonly string[];
}

// The written effects, parameter types and result type, in the given type variables and the function's own capability variables.
const validateSignature = (environment: Environment, shape: FunctionShape, types: TypeVariables): void => {
  const scope = { aliases: environment.aliases, capabilities: environment.capabilities, ...types, capabilityVariables: new Set([...types.enclosing ?? [], ...requirementVariables(environment.aliases, shape.effects).keys()]) };
  validateEffectSet(scope, shape.effects);
  for (const parameter of shape.parameters) {validateType({ ...scope, captureParametersOnly: true }, parameter.type);}
  validateType(scope, shape.result);
  if (!isComputation(environment.aliases, shape.result)) {fail(shape.result.loc, "a function result must be a computation type");}
};

// A thunk-local function captures enclosing capability variables; only a handler clause inherits abort permission.
const functionContext = (expression: Of<"function">, context: CheckContext, types: TypeVariables): CheckContext => {
  const own = requirementVariables(context.aliases, expression.effects);
  const received = receivedValues(expression.parameters, { ...context, clause: context.allowFunctionAbort });
  return {
    ...context,
    values: new Map([...context.values, ...received]),
    computations: new Set([...context.computations, ...computationParameters(context.aliases, expression.parameters)]),
    types: types.variables,
    captureVariables: types.captureVariables,
    erased: types.erased,
    joins: new Map(),
    // A clause's own caps are the ones its operation declares, which the performer passes: aborting through them leaves
    // The clause for the performer's with, past the clause's boundary.
    abortTargets: context.allowFunctionAbort ? new Map([...context.abortTargets, ...received.flatMap(([, type]: Readonly<(typeof received)[number]>) => capturesOf(context.aliases, type).map((scope): [string, number] => [captureKey(context.aliases, scope), context.boundaries.length - 1])), ...[...own.keys()].map((name): [string, number] => [name, context.boundaries.length])]) : context.abortTargets,
    aborts: context.aborts,
    allowFunctionAbort: false,
    boundaries: context.allowFunctionAbort ? context.boundaries : [...context.boundaries, { marked: expression.aborts, name: "lambda", clause: false }],
    capabilities: context.allowFunctionAbort || context.thunkBody === expression ? new Map([...outerVariables(context.capabilities), ...own]) : own,
    evidence: context.allowFunctionAbort || context.thunkBody === expression ? new Map([...context.evidence].filter(([key]: readonly [string, string]) => !own.has(key))) : new Map(),
  };
};

// A function value demands nothing where it is written; its body's effects are owed where it is called.
const elaborateFunction: ComputRule<"function"> = (expression) => ({ context }, checker) => {
  validateTypeParameters(expression.typeParameters);
  const own = expression.typeParameters.filter((parameter) => parameter.kindAnnotation !== "capture").map(({ name }) => name);
  const captures = expression.typeParameters.filter((parameter) => parameter.kindAnnotation === "capture").map(({ name }) => name);
  const types = { captureVariables: new Set([...(context.captureVariables ?? []), ...captures]), variables: new Set([...context.types, ...own]), erased: new Set([...context.erased, ...own]) };
  validateSignature(checker.environment, expression, { ...types, enclosing: context.allowFunctionAbort || context.thunkBody === expression ? [...context.capabilities.keys()] : [] });
  const inner = functionContext(expression, context, types);
  // A handler clause may hand back an argument, or a cell it builds from its Alloc; the perform joins their localities.
  const argumentScopes = context.allowFunctionAbort ? [...expression.parameters.flatMap(({ name, type }) => capturesOf(context.aliases, inner.values.get(name) ?? type).filter((capture) => isScope(capture))), ...allocators(expression.effects)] : [];
  const elaborated = elaborateFunctionBody({ ...expression, argumentScopes }, inner, checker);
  return { term: { ...expression, body: elaborated.term.body, type: elaborated.term.type, evidenceKeys: elaborated.term.evidenceKeys }, demand: noDemand };
};

export { elaborateFunction, validateSignature };

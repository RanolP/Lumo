import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { ComputRule, Of } from "#src/typing/elaboration.ts";
import { allocators, noDemand } from "#src/effects/demand.ts";
import { captureId, capturesOf, isScope } from "#src/types/equivalence.ts";
import { computationParameters, receivedValues } from "#src/typing/parameters.ts";
import { effectNames, requireCapabilityNames } from "#src/typing/context.ts";
import { outerVariables, requirementVariables } from "#src/effects/variables.ts";
import { resolvedType, typeScope } from "#src/typing/elaboration.ts";
import { validateEffectSet, validateType, validateTypeParameters } from "#src/types/validate.ts";
import type { FunctionShape } from "#src/typing/function-body.ts";
import { elaborateFunctionBody } from "#src/typing/function-body.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";

// The type variables a signature or body may name, and those among them with no runtime form.
interface TypeVariables {
  readonly variables: Readonly<ReadonlySet<string>>;
  readonly erased: Readonly<ReadonlySet<string>>;
  // The enclosing capability variables a thunk-local function captures, which its result's capture sets may name.
  readonly enclosing?: readonly number[];
  // The enclosing local values its types may name.
  readonly values?: Readonly<ReadonlySet<string>>;
}

// The written effects, parameter types and result type, in the given type variables and the function's own capability variables.
const validateSignature = (environment: Environment, shape: FunctionShape, types: TypeVariables): void => {
  const scope = { aliases: environment.aliases, capabilities: environment.capabilities, ...types, capabilityVariables: new Set([...types.enclosing ?? [], ...requirementVariables(environment.aliases, shape.effects).keys()]) };
  validateEffectSet(scope, shape.effects);
  const values = new Set(types.values);
  for (const parameter of shape.parameters) {
    validateType({ ...scope, values: new Set(values), valuesOnly: true }, parameter.type, parameter.place ?? { loc: parameter.loc });
    values.add(parameter.name);
  }
  const place = shape.resultPlace ?? { loc: shape.loc };
  validateType({ ...scope, values }, shape.result, place);
  if (!isComputation(environment.aliases, shape.result)) {fail(place.loc, "a function result must be a computation type");}
};

// A thunk-local function captures enclosing capability variables; only a handler clause inherits abort permission.
const functionContext = (expression: Of<"function">, context: CheckContext, types: TypeVariables): CheckContext => {
  const own = requirementVariables(context.aliases, expression.effects);
  const capabilities = context.allowFunctionAbort || context.thunkBody === expression ? new Map([...outerVariables(context.capabilities), ...own]) : own;
  requireCapabilityNames(context, effectNames(expression.effects));
  const received = receivedValues(expression.parameters, { ...context, capabilities });
  return {
    ...context,
    values: new Map([...context.values, ...received]),
    computations: new Set([...context.computations, ...computationParameters(context.aliases, expression.parameters)]),
    types: types.variables,
    erased: types.erased,
    joins: new Map(),
    // A clause's own caps are the ones its operation declares, which the performer passes: aborting through them leaves
    // The clause for the performer's with, past the clause's boundary.
    abortTargets: context.allowFunctionAbort ? new Map([...context.abortTargets, ...received.flatMap(([, type]: Readonly<(typeof received)[number]>) => capturesOf(context.aliases, type).map((scope): [number, number] => [captureId(context.aliases, scope), context.boundaries.length - 1])), ...[...own.keys()].map((id): [number, number] => [id, context.boundaries.length])]) : context.abortTargets,
    aborts: context.aborts,
    allowFunctionAbort: false,
    boundaries: context.allowFunctionAbort ? context.boundaries : [...context.boundaries, { marked: expression.aborts, name: "lambda", clause: false }],
    capabilities,
    evidence: context.allowFunctionAbort || context.thunkBody === expression ? new Map([...context.evidence].filter(([id]: readonly [number, unknown]) => !own.has(id))) : new Map(),
  };
};

// A function value demands nothing where it is written; its body's effects are owed where it is called.
const elaborateFunction: ComputRule<"function"> = (expression) => ({ context }, checker) => {
  validateTypeParameters(expression.typeParameters);
  const own = expression.typeParameters.map(({ name }) => name);
  const types = { variables: new Set([...context.types, ...own]), erased: new Set([...context.erased, ...own]) };
  validateSignature(checker.environment, expression, { ...types, enclosing: context.allowFunctionAbort || context.thunkBody === expression ? [...context.capabilities.keys()] : [], values: typeScope(checker.environment, context).values });
  const inner = functionContext(expression, context, types);
  // A handler clause may hand back an argument, or a cell it builds from its Alloc; the perform joins their localities.
  const argumentScopes = context.allowFunctionAbort ? [...expression.parameters.flatMap(({ name, type }) => capturesOf(context.aliases, inner.values.get(name) ?? type).filter((capture) => isScope(capture))), ...allocators(expression.effects)] : [];
  const elaborated = elaborateFunctionBody({ ...expression, argumentScopes }, inner, checker);
  // Its signature may name values around it, which stand for what they hold; its own parameters stay bound in it.
  return { term: { ...expression, body: elaborated.term.body, type: resolvedType(context, elaborated.term.type), receives: elaborated.term.receives }, demand: noDemand };
};

export { elaborateFunction, validateSignature };

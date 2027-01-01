import type { CapabilityReference, Capture, FunctionDeclaration, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, Elaborated } from "#src/typing/elaboration.ts";
import { checked, notTail, resolvedType } from "#src/typing/elaboration.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { TypedComput } from "#src/typing/typed.ts";
import { atLocality } from "#src/types/normalize.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { computationParameters } from "#src/typing/parameters.ts";
import { made } from "#src/syntax.ts";
import { nonlinearNames } from "#src/typing/context.ts";
import { receivedInstances } from "#src/effects/demand.ts";
import { requireNoLocalTail } from "#src/typing/function-escape.ts";

// What a function expression and a function declaration have in common.
type FunctionShape = Pick<FunctionDeclaration, "aborts" | "body" | "effects" | "loc" | "parameters" | "result" | "resultPlace" | "typeParameters">;

interface ElaboratedFunction {
  readonly body: TypedComput;
  readonly type: Type;
  readonly receives: readonly CapabilityReference[];
}

const checkParameterLinearity = (shape: FunctionShape, context: CheckContext, environment: Environment): void => {
  const computations = computationParameters(environment.aliases, shape.parameters);
  const globals = nonlinearNames(context, environment, computations);
  const linear = shape.parameters.filter(({ name }) => !computations.includes(name));
  const bodyUsage = usage(shape.body, globals);
  for (const parameter of linear) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
  checkConsumptionOrder(shape.body, linear.map(({ name }) => name), globals);
};

// The body checked against the written result. A handler clause's result may also be local to the scopes it holds its
// Arguments in, `argumentScopes`: the perform joins their localities (perform.ts).
const elaborateFunctionBody = (shape: FunctionShape & { readonly argumentScopes?: readonly Capture[] }, context: CheckContext, checker: Checker): Elaborated<ElaboratedFunction> => {
  const { environment } = checker;
  // The result may name the parameters, which hold their call scopes here.
  const result = resolvedType(context, shape.result);
  const body = checker.comput(shape.body, { context, hint: result, tail: notTail });
  checked(environment, body.term, atLocality(environment.aliases, result, shape.argumentScopes ?? []));
  requireNoLocalTail(body.term, { parameters: shape.parameters, context });
  if (!environment.lmir) {checkParameterLinearity(shape, context, environment);}
  const type: Type = made({
    kind: "function",
    aborts: shape.aborts,
    effects: shape.effects,
    parameters: shape.parameters.map(({ name, type: parameter }) => ({ name, type: parameter })),
    result: shape.result,
    });
  const generalized: Type = shape.typeParameters.length === 0 ? type : made({ kind: "forall", parameters: shape.typeParameters, body: type });
  return { term: { body: body.term, type: generalized, receives: receivedInstances(context.aliases, shape.effects) }, demand: body.demand };
};

export type { FunctionShape };
export { elaborateFunctionBody };

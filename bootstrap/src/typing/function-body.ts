import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, Elaborated } from "#src/typing/elaboration.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { TypedComput } from "#src/typing/typed.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { checked } from "#src/typing/elaboration.ts";
import { includeRowRequirements } from "#src/effects/row.ts";

// What a function expression and a function declaration have in common.
type FunctionShape = Pick<FunctionDeclaration, "body" | "effects" | "loc" | "parameters" | "result" | "typeParameters">;

interface ElaboratedFunction {
  readonly body: TypedComput;
  readonly type: Type;
}

const checkParameterLinearity = (shape: FunctionShape, environment: Environment): void => {
  const globals = new Set(environment.functions.keys());
  const bodyUsage = usage(shape.body, globals);
  for (const parameter of shape.parameters) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
  checkConsumptionOrder(shape.body, shape.parameters.map(({ name }) => name), globals);
};

// The body checked against the written result, and the function type with every capability the body takes from an effect row.
const elaborateFunctionBody = (shape: FunctionShape, context: CheckContext, checker: Checker): Elaborated<ElaboratedFunction> => {
  const { environment } = checker;
  const body = checker.comput(shape.body, { context, hint: shape.result, tail: true });
  checked(environment, body.term, shape.result);
  if (!environment.lmir) {checkParameterLinearity(shape, environment);}
  const type: Type = {
    kind: "function",
    effects: includeRowRequirements(shape.effects, body.demand, { aliases: context.aliases, loc: shape.loc }),
    parameters: shape.parameters.map(({ type: parameter }) => parameter),
    result: shape.result,
    loc: shape.loc,
  };
  const generalized: Type = shape.typeParameters.length === 0 ? type : { kind: "forall", parameters: shape.typeParameters, body: type, loc: shape.loc };
  return { term: { body: body.term, type: generalized }, demand: body.demand };
};

export type { FunctionShape };
export { elaborateFunctionBody };

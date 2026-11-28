import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, Elaborated } from "#src/typing/elaboration.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { TypedComput } from "#src/typing/typed.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { checked } from "#src/typing/elaboration.ts";
import { computationParameters } from "#src/typing/parameters.ts";
import { evidenceKeys } from "#src/effects/demand.ts";
import { includeRowRequirements } from "#src/effects/row.ts";
import { requireNoJailedTail } from "#src/typing/function-escape.ts";

// What a function expression and a function declaration have in common.
type FunctionShape = Pick<FunctionDeclaration, "body" | "effects" | "loc" | "parameters" | "result" | "typeParameters">;

interface ElaboratedFunction {
  readonly body: TypedComput;
  readonly type: Type;
  readonly evidenceKeys: readonly string[];
}

const checkParameterLinearity = (shape: FunctionShape, environment: Environment): void => {
  const computations = computationParameters(environment.aliases, shape.parameters);
  const globals = new Set([...environment.functions.keys(), ...computations]);
  const linear = shape.parameters.filter(({ name }) => !computations.includes(name));
  const bodyUsage = usage(shape.body, globals);
  for (const parameter of linear) {requireLinear(parameter.name, bodyUsage, parameter.loc);}
  checkConsumptionOrder(shape.body, linear.map(({ name }) => name), globals);
};

// The body checked against the written result, and the function type with every capability the body takes from an effect row.
const elaborateFunctionBody = (shape: FunctionShape, context: CheckContext, checker: Checker): Elaborated<ElaboratedFunction> => {
  const { environment } = checker;
  const body = checker.comput(shape.body, { context, hint: shape.result, tail: true });
  checked(environment, body.term, shape.result);
  requireNoJailedTail(body.term, { parameters: shape.parameters, context });
  if (!environment.lmir) {checkParameterLinearity(shape, environment);}
  const effects = includeRowRequirements(shape.effects, body.demand, { aliases: context.aliases, loc: shape.loc });
  const type: Type = {
    kind: "function",
    effects,
    parameters: shape.parameters.map(({ type: parameter }) => parameter),
    result: shape.result,
    loc: shape.loc,
  };
  const generalized: Type = shape.typeParameters.length === 0 ? type : { kind: "forall", parameters: shape.typeParameters, body: type, loc: shape.loc };
  return { term: { body: body.term, type: generalized, evidenceKeys: evidenceKeys(context.aliases, effects) }, demand: body.demand };
};

export type { FunctionShape };
export { elaborateFunctionBody };

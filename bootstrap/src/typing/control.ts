import type { CheckContext, Environment, JoinInfo } from "#src/typing/context.ts";
import type { Checker, ComputRule, ElaboratedComput, Of, Site } from "#src/typing/elaboration.ts";
import { checked, collect, isNever, typeScope } from "#src/typing/elaboration.ts";
import { element, fail } from "#src/diagnostic.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { Type } from "#src/syntax.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { describe } from "#src/types/describe.ts";
import { neverType } from "#src/typing/context.ts";
import { normalize } from "#src/types/normalize.ts";
import { validateValueType } from "#src/types/validate.ts";

const elaborateReturn: ComputRule<"return"> = (expression) => ({ context, hint }, checker) => {
  const target = hint === undefined ? undefined : normalize(checker.environment.aliases, hint);
  const value = checker.value(expression.value, { context, hint: target?.kind === "return" ? target.value : undefined });
  return { term: { ...expression, value: value.term, type: { kind: "return", value: value.term.type, loc: expression.loc } }, demand: value.demand };
};

// Explicit dup and drop belong to the surface language; LMIR leaves linearity to its producer.
const requireSurface = (environment: Environment, expression: Of<"dup" | "drop">): void => {
  if (environment.lmir) {fail(expression.loc, `${expression.kind} is not part of LMIR`);}
};

const elaborateDup: ComputRule<"dup"> = (expression) => ({ context }, checker) => {
  requireSurface(checker.environment, expression);
  if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
  const value = checker.value(expression.value, { context, hint: undefined });
  return { term: { ...expression, value: value.term, type: { kind: "return", value: value.term.type, loc: expression.loc } }, demand: value.demand };
};

const elaborateDrop: ComputRule<"drop"> = (expression) => ({ context }, checker) => {
  requireSurface(checker.environment, expression);
  const value = checker.value(expression.value, { context, hint: undefined });
  return { term: { ...expression, value: value.term, type: { kind: "return", value: { kind: "tuple", items: [], loc: expression.loc }, loc: expression.loc } }, demand: value.demand };
};

// Let binds only what a computation returns: its value must have type return T (or never return).
const elaborateLet: ComputRule<"let"> = (expression) => ({ context, hint, tail }, checker) => {
  const value = checker.comput(expression.value, { context, hint: undefined, tail: false });
  const returned = normalize(checker.environment.aliases, value.term.type);
  if (returned.kind !== "return" && !isNever(returned)) {
    fail(expression.value.loc, `let binds only a computation of type return T, found ${describe(value.term.type)}`);
  }
  const values = expression.name === "_" ? context.values : new Map<string, Type>([...context.values, [expression.name, returned.kind === "return" ? returned.value : value.term.type]]);
  const body = checker.comput(expression.body, { context: { ...context, values }, hint, tail });
  return { term: { ...expression, value: value.term, body: body.term, type: body.term.type }, demand: combineDemands([value.demand, body.demand]) };
};

const withJoin = (context: CheckContext, name: string, join: JoinInfo): Readonly<ReadonlyMap<string, JoinInfo>> => new Map([...context.joins, [name, join]]);

// A recursive join may not capture a linear value: each one it uses must arrive as a join parameter.
const checkJoinLinearity = (expression: Of<"join">, environment: Environment): void => {
  const globals = new Set([...environment.functions.keys(), expression.name]);
  const joinUsage = usage(expression.joinBody, globals);
  for (const parameter of expression.parameters) {requireLinear(parameter.name, joinUsage, parameter.loc);}
  const captured = [...joinUsage.keys()].find((name) => !expression.parameters.some((parameter) => parameter.name === name));
  if (captured !== undefined) {fail(expression.joinBody.loc, `linear value '${captured}' captured by recursive join; pass it as a join parameter`);}
  checkConsumptionOrder(expression.joinBody, expression.parameters.map(({ name }) => name), globals);
};

// Inside its own body a join's result is only the expected type.
const joinBodyContext = (expression: Of<"join">, { context, hint }: Site, environment: Environment): CheckContext => {
  const scope = typeScope(environment, context);
  for (const parameter of expression.parameters) {validateValueType(scope, parameter.type, "join parameters must be value types");}
  const values = new Map([...context.values, ...expression.parameters.map(({ name, type }): [string, Type] => [name, type])]);
  return { ...context, values, joins: withJoin(context, expression.name, { parameters: expression.parameters, result: hint }) };
};

const elaborateJoinBody = (expression: Of<"join">, site: Site, checker: Checker): ElaboratedComput => {
  const { environment } = checker;
  const { hint } = site;
  const joinContext = joinBodyContext(expression, site, environment);
  const joinBody = checker.comput(expression.joinBody, { context: joinContext, hint, tail: true });
  if (hint !== undefined) {checked(environment, joinBody.term, hint);}
  if (!environment.lmir) {checkJoinLinearity(expression, environment);}
  return joinBody;
};

// After its body, a join without an expected type returns what its body does.
const elaborateJoin: ComputRule<"join"> = (expression) => (site, checker) => {
  const { context, hint, tail } = site;
  const joinBody = elaborateJoinBody(expression, site, checker);
  const result = hint ?? joinBody.term.type;
  const body = checker.comput(expression.body, { context: { ...context, joins: withJoin(context, expression.name, { parameters: expression.parameters, result }) }, hint: result, tail });
  return { term: { ...expression, joinBody: joinBody.term, body: checked(checker.environment, body.term, result), type: result }, demand: combineDemands([joinBody.demand, body.demand]) };
};

const elaborateJump: ComputRule<"jump"> = (expression) => ({ context, tail }, checker) => {
  if (!tail) {fail(expression.loc, "jump is only allowed in tail position");}
  const join = context.joins.get(expression.name);
  if (join === undefined) {fail(expression.loc, `unknown join point '${expression.name}'`);}
  if (join.parameters.length !== expression.arguments.length) {fail(expression.loc, `join point expects ${join.parameters.length} argument(s)`);}
  const typedArguments = collect(expression.arguments.map((argument, index) => {
    const parameter = element(join.parameters, index, expression.loc);
    const value = checker.value(argument, { context, hint: parameter.type });
    return { term: checked(checker.environment, value.term, parameter.type), demand: value.demand };
  }));
  return { term: { ...expression, arguments: typedArguments.term, type: join.result ?? neverType(expression.loc) }, demand: typedArguments.demand };
};

export { elaborateDrop, elaborateDup, elaborateJoin, elaborateJump, elaborateLet, elaborateReturn };

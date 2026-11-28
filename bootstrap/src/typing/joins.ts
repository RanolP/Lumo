import type { CheckContext, Environment, JoinInfo } from "#src/typing/context.ts";
import type { Checker, Elaborated, Site } from "#src/typing/elaboration.ts";
import type { Type, WithJoin } from "#src/syntax.ts";
import { checked, typeScope } from "#src/typing/elaboration.ts";
import { requireLinear, usage } from "#src/linearity/usage.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import type { TypedWithJoin } from "#src/typing/typed.ts";
import { checkConsumptionOrder } from "#src/linearity/consumption.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { fail } from "#src/diagnostic.ts";
import { validateValueType } from "#src/types/validate.ts";

// A recursive join may not capture a linear value: each one it uses must arrive as a join parameter.
const checkJoinLinearity = (join: WithJoin, names: readonly string[], environment: Environment): void => {
  const globals = new Set([...environment.functions.keys(), ...names]);
  const joinUsage = usage(join.joinBody, globals);
  for (const parameter of join.parameters) {requireLinear(parameter.name, joinUsage, parameter.loc);}
  const captured = [...joinUsage.keys()].find((name) => !join.parameters.some((parameter) => parameter.name === name));
  if (captured !== undefined) {fail(join.joinBody.loc, `linear value '${captured}' captured by recursive join; pass it as a join parameter`);}
  checkConsumptionOrder(join.joinBody, join.parameters.map(({ name }) => name), globals);
};

// Inside a join body the block's joins are all visible, and a jump's result is the block's result.
const joinsIn = (joins: readonly WithJoin[], context: CheckContext, result: Type | undefined): Readonly<ReadonlyMap<string, JoinInfo>> =>
  new Map([...context.joins, ...joins.map((join): [string, JoinInfo] => [join.name, { parameters: join.parameters, result }])]);

interface JoinSite { readonly join: WithJoin; readonly site: Site; readonly joins: Readonly<ReadonlyMap<string, JoinInfo>> }

const joinBodyContext = ({ join, site, joins }: JoinSite, environment: Environment): CheckContext => {
  const { context } = site;
  const scope = typeScope(environment, context);
  for (const parameter of join.parameters) {validateValueType(scope, parameter.type, "join parameters must be value types");}
  const values = new Map([...context.values, ...join.parameters.map(({ name, type }): [string, Type] => [name, type])]);
  return { ...context, values, joins };
};

interface Joined {
  readonly entries: readonly TypedWithJoin[];
  readonly joins: Readonly<ReadonlyMap<string, JoinInfo>>;
  // What every join body returns: the expected type, else what the first join body does; absent when the block has no join.
  readonly result: Type | undefined;
  readonly demand: EffectDemand;
}

interface JoinStep extends JoinSite { readonly result: Type | undefined; readonly names: readonly string[] }

const elaborateJoin = ({ join, site, joins, result, names }: JoinStep, checker: Checker): Elaborated<TypedWithJoin> => {
  const { environment } = checker;
  const body = checker.comput(join.joinBody, { context: joinBodyContext({ join, site, joins }, environment), hint: result, tail: true });
  if (result !== undefined) {checked(environment, body.term, result);}
  if (!environment.lmir) {checkJoinLinearity(join, names, environment);}
  return { term: { ...join, joinBody: body.term }, demand: body.demand };
};

// Each body is checked against the result the earlier ones fixed; the first one fixes it when the site gave none.
const elaborateJoins = (joins: readonly WithJoin[], site: Site, checker: Checker): Joined => {
  const names = joins.map(({ name }) => name);
  const before = joinsIn(joins, site.context, site.hint);
  const done: Elaborated<TypedWithJoin>[] = [];
  let result = site.hint;
  for (const join of joins) {
    const elaborated = elaborateJoin({ join, site, joins: before, result, names }, checker);
    result ??= elaborated.term.joinBody.type;
    done.push(elaborated);
  }
  return { entries: done.map(({ term }) => term), joins: joinsIn(joins, site.context, result), result, demand: combineDemands(done.map(({ demand }) => demand)) };
};

export { elaborateJoins };

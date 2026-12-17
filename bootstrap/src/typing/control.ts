import type { ComputRule, Of } from "#src/typing/elaboration.ts";
import { checked, collect, notTail } from "#src/typing/elaboration.ts";
import { element, fail } from "#src/diagnostic.ts";
import { neverReturn, requireValueNames } from "#src/typing/context.ts";
import type { Environment } from "#src/typing/context.ts";
import type { Type } from "#src/syntax.ts";
import { combineDemands } from "#src/effects/demand.ts";
import { describe } from "#src/types/describe.ts";
import { normalize } from "#src/types/normalize.ts";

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

// Let binds only what a computation returns: its value must have type return T.
const elaborateLet: ComputRule<"let"> = (expression) => ({ context, hint, tail }, checker) => {
  const value = checker.comput(expression.value, { context, hint: undefined, tail: notTail });
  const returned = normalize(checker.environment.aliases, value.term.type);
  if (returned.kind !== "return") {
    fail(expression.value.loc, `let binds only a computation of type return T, found ${describe(value.term.type)}`);
  }
  if (expression.name !== "_") {requireValueNames(context.capabilities, [expression]);}
  const values = expression.name === "_" ? context.values : new Map<string, Type>([...context.values, [expression.name, returned.value]]);
  const body = checker.comput(expression.body, { context: { ...context, values }, hint, tail });
  return { term: { ...expression, value: value.term, body: body.term, type: body.term.type }, demand: combineDemands([value.demand, body.demand]) };
};

const elaborateJump: ComputRule<"jump"> = (expression) => ({ context, tail }, checker) => {
  const join = context.joins.get(expression.name);
  if (join === undefined) {fail(expression.loc, `unknown join point '${expression.name}'`);}
  if (!tail.has(expression.name)) {fail(expression.loc, `jump to '${expression.name}' is only allowed in tail position of its join point`);}
  if (join.parameters.length !== expression.arguments.length) {fail(expression.loc, `join point expects ${join.parameters.length} argument(s)`);}
  const typedArguments = collect(expression.arguments.map((argument, index) => {
    const parameter = element(join.parameters, index, expression.loc);
    const value = checker.value(argument, { context, hint: parameter.type });
    return { term: checked(checker.environment, value.term, parameter.type), demand: value.demand };
  }));
  return { term: { ...expression, arguments: typedArguments.term, type: join.result ?? neverReturn(expression.loc) }, demand: typedArguments.demand };
};

export { elaborateDrop, elaborateDup, elaborateJump, elaborateLet, elaborateReturn };

import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Comput, Type, Value } from "#src/syntax.ts";
import type { TypedComput, TypedValue } from "#src/typing/typed.ts";
import type { Checker } from "#src/typing/elaboration.ts";
import { checked } from "#src/typing/elaboration.ts";
import { computRules } from "#src/typing/comput.ts";
import { dispatch } from "#src/syntax.ts";
import { valueRules } from "#src/typing/value.ts";

// Where a term is checked against a type.
interface Expected {
  readonly context: CheckContext;
  readonly type: Type;
  readonly tail?: boolean;
}

// Where a computation's type is inferred.
interface Position {
  readonly context: CheckContext;
  readonly tail?: boolean;
}

// One checker per environment; the two sorts reach each other through it.
const checkerFor = (environment: Environment): Checker => {
  const checker: Checker = {
    environment,
    value: (value, site) => dispatch(value, valueRules)(site, checker),
    comput: (comput, site) => dispatch(comput, computRules)(site, checker),
  };
  return checker;
};

const infer_v = (environment: Environment, value: Value, context: CheckContext): TypedValue => checkerFor(environment).value(value, { context, hint: undefined }).term;

const check_v = (environment: Environment, value: Value, expected: Expected): TypedValue =>
  checked(environment, checkerFor(environment).value(value, { context: expected.context, hint: expected.type }).term, expected.type);

const infer_c = (environment: Environment, comput: Comput, position: Position): TypedComput =>
  checkerFor(environment).comput(comput, { context: position.context, hint: undefined, tail: position.tail ?? false }).term;

const check_c = (environment: Environment, comput: Comput, expected: Expected): TypedComput =>
  checked(environment, checkerFor(environment).comput(comput, { context: expected.context, hint: expected.type, tail: expected.tail ?? false }).term, expected.type);

export { check_c, check_v, checkerFor, infer_c, infer_v };

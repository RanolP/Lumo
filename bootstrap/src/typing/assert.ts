import type { ComputRule, ValueRules } from "#src/typing/elaboration.ts";
import { validateType, validateValueType } from "#src/types/validate.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";
import { omitsCaptures } from "#src/typing/allocation.ts";
import { requireAssignable } from "#src/types/equivalence.ts";
import { typeScope } from "#src/typing/elaboration.ts";

// An assertion checks its operand against the written type and is reported at the assertion.
const assertValue: ValueRules["assertValue"] = (expression) => ({ context }, checker) => {
  const { environment } = checker;
  validateValueType(typeScope(environment, context), expression.type, "an asserted value must have a value type");
  const value = checker.value(expression.value, { context, hint: expression.type });
  // A rolled cell's type written with no capture set takes the one the roll infers.
  const type = expression.value.kind === "roll" && omitsCaptures(expression.type) ? value.term.type : expression.type;
  requireAssignable(environment.aliases, { type: value.term.type, loc: expression.loc }, type);
  return { term: { ...expression, type, value: value.term }, demand: value.demand };
};

const assertComput: ComputRule<"assertComput"> = (expression) => ({ context, tail }, checker) => {
  const { environment } = checker;
  validateType(typeScope(environment, context), expression.type);
  if (!isComputation(environment.aliases, expression.type)) {fail(expression.type.loc, "an asserted computation must have a computation type");}
  const value = checker.comput(expression.value, { context, hint: expression.type, tail });
  requireAssignable(environment.aliases, { type: value.term.type, loc: expression.loc }, expression.type);
  return { term: { ...expression, value: value.term }, demand: value.demand };
};

export { assertComput, assertValue };

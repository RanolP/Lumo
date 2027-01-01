import type { ComputRule, ValueRules } from "#src/typing/elaboration.ts";
import { resolvedType, typeScope } from "#src/typing/elaboration.ts";
import { validateType, validateValueType } from "#src/types/validate.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";
import { omitsCaptures } from "#src/typing/allocation.ts";
import { requireAssignable } from "#src/types/equivalence.ts";

// An assertion checks its operand against the written type, where a value a capture set names stands for what it holds,
// And is reported at the assertion. The term keeps the type as written, for the stages after the checker.
const assertValue: ValueRules["assertValue"] = (expression) => ({ context }, checker) => {
  const { environment } = checker;
  validateValueType(typeScope(environment, context), expression.type, { place: expression.place ?? { loc: expression.loc }, message: "an asserted value must have a value type" });
  const resolved = resolvedType(context, expression.type);
  const value = checker.value(expression.value, { context, hint: resolved });
  // A rolled cell's type written with no capture set takes the one the roll infers.
  const inferred = expression.value.kind === "roll" && omitsCaptures(expression.type);
  const type = inferred ? value.term.type : resolved;
  requireAssignable(environment.aliases, { type: value.term.type, loc: expression.loc }, type);
  return { term: { ...expression, type, written: inferred ? type : expression.type, value: value.term }, demand: value.demand };
};

const assertComput: ComputRule<"assertComput"> = (expression) => ({ context, tail }, checker) => {
  const { environment } = checker;
  const place = expression.place ?? { loc: expression.loc };
  validateType(typeScope(environment, context), expression.type, place);
  if (!isComputation(environment.aliases, expression.type)) {fail(place.loc, "an asserted computation must have a computation type");}
  const type = resolvedType(context, expression.type);
  const value = checker.comput(expression.value, { context, hint: type, tail });
  requireAssignable(environment.aliases, { type: value.term.type, loc: expression.loc }, type);
  return { term: { ...expression, type, written: expression.type, value: value.term }, demand: value.demand };
};

export { assertComput, assertValue };

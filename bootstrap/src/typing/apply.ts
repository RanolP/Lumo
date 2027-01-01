import type { Checker, ComputRule, Elaborated, Of } from "#src/typing/elaboration.ts";
import type { Comput, EffectReference, Loc, NameValue, Type } from "#src/syntax.ts";
import type { TypedComput, TypedNameValue } from "#src/typing/typed.ts";
import { appliedArguments, calleeEvidence } from "#src/typing/call-types.ts";
import { callCapabilities, handedVariable } from "#src/typing/call-capabilities.ts";
import { capabilityMayAbort, forcedMayAbort, requireAbortingCall, resumedAt } from "#src/typing/clause.ts";
import { checkArguments, notTail, typeScope } from "#src/typing/elaboration.ts";
import { combineDemands, noDemand, requireEffects } from "#src/effects/demand.ts";
import { requireNoErased, validateValueType } from "#src/types/validate.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypeScope } from "#src/types/validate.ts";
import { fail } from "#src/diagnostic.ts";

interface ElaboratedCallee extends Elaborated<TypedNameValue | TypedComput> {
  // The computation type the callee is applied at: a forced global's computation, or the callee computation's own type.
  readonly type: Type;
}

// A computation parameter is called like a global function; it is held as a thunk made in the caller's scope.
// The thunk a call forces to reach its callee, directly or through a bundle member: its captures name where an fn! call may abort to.
const heldThunk = (callee: TypedNameValue | TypedComput): Type | undefined => {
  if (callee.kind === "force") {return callee.value.type;}
  if (callee.kind === "bundleAccess" && callee.bundle.kind === "force") {return callee.bundle.value.type;}
  return undefined;
};

const calledParameter = (expression: NameValue, type: Extract<Type, { readonly kind: "thunk" }>, aliases: CheckContext["aliases"]): ElaboratedCallee => ({
  term: { kind: "force", value: { ...expression, type }, evidence: [], mayAbort: forcedMayAbort(aliases, type), type: type.computation, loc: expression.loc },
  type: type.computation,
  demand: noDemand,
});

const elaborateNamedCallee = (expression: NameValue, context: CheckContext): ElaboratedCallee => {
  const type = context.values.get(expression.name);
  if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
  if (type.kind === "thunk" && type === context.globals.get(expression.name)) {return { term: { ...expression, type }, type: type.computation, demand: noDemand };}
  if (type.kind === "thunk" && context.computations.has(expression.name)) {return calledParameter(expression, type, context.aliases);}
  return fail(expression.loc, "only a global function name or a computation parameter is called directly; force a thunk with '{force f}(...)'");
};

// A value callee is implicitly forced only when it names a global function that no local shadows.
const elaborateCallee = (expression: NameValue | Comput, context: CheckContext, checker: Checker): ElaboratedCallee => {
  if (expression.kind !== "name") {
    const callee = checker.comput(expression, { context, hint: undefined, tail: notTail });
    return { ...callee, type: callee.term.type };
  }
  return elaborateNamedCallee(expression, context);
};

const validateTypeArguments = (expression: Of<"call">, scope: TypeScope): void => {
  for (const [index, argument] of expression.typeArguments.entries()) {validateValueType(scope, argument, { place: expression.places?.[index] ?? { loc: expression.loc }, message: "type arguments must be value types" });}
};

// A call at an erased type parameter, a function expression's own, would put it in a cap type argument, which has no instantiation to name the cap's handler by.
const validateErasedEffects = (effects: readonly EffectReference[], context: CheckContext, loc: Loc): void => {
  for (const effect of effects) {requireNoErased({ ...effect, loc }, context.erased);}
};

const elaborateCall: ComputRule<"call"> = (expression) => ({ context }, checker) => {
  validateTypeArguments(expression, typeScope(checker.environment, context));
  const callee = elaborateCallee(expression.callee, context, checker);
  const { declared, typedArguments } = appliedArguments(expression, callee.type, { context, checker });
  validateErasedEffects(declared.effects, context, expression.loc);
  const capabilities = callCapabilities(expression, declared.effects, context);
  const owed = requireEffects(capabilities.required, context, expression.loc);
  checkArguments(checker.environment, typedArguments.term, { parameters: declared.parameters.map(({ type }) => type), loc: expression.loc });
  requireAbortingCall(context, checker.environment, { aborts: declared.aborts, held: heldThunk(callee.term), arguments: typedArguments.term.map(({ type }) => type), effects: declared.effects, variable: (effect) => handedVariable(context, expression.capabilityArguments, effect), loc: expression.loc });
  return {
    term: { ...expression, callee: callee.term, capabilityArguments: capabilities.arguments, arguments: typedArguments.term, evidence: calleeEvidence(expression, callee.type, { context: capabilities.context, environment: checker.environment }), mayAbort: declared.aborts || declared.effects.some((effect) => capabilityMayAbort(checker.environment, effect.capability)), type: resumedAt(context.aliases, declared.result, { held: capabilities.held, arguments: [] }) },
    demand: combineDemands([callee.demand, typedArguments.demand, owed]),
  };
};

export { elaborateCall };
export { elaboratePerform } from "#src/typing/perform.ts";

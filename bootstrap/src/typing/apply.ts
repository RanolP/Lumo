import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, ComputRule, Elaborated, FunctionType, Of } from "#src/typing/elaboration.ts";
import type { Comput, EffectReference, Loc, NameValue, Type } from "#src/syntax.ts";
import type { TypedComput, TypedNameValue } from "#src/typing/typed.ts";
import { checkArguments, elaborateArguments, typeScope } from "#src/typing/elaboration.ts";
import { combineDemands, effectEvidence, noDemand, requireEffects } from "#src/effects/demand.ts";
import { element, fail } from "#src/diagnostic.ts";
import { instantiate, normalize } from "#src/types/normalize.ts";
import { requireNoErased, validateValueType } from "#src/types/validate.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { TypeScope } from "#src/types/validate.ts";
import { callCapabilities } from "#src/typing/call-capabilities.ts";
import { requireAbortingCall } from "#src/typing/clause.ts";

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

const calledParameter = (expression: NameValue, type: Extract<Type, { readonly kind: "thunk" }>): ElaboratedCallee => ({
  term: { kind: "force", value: { ...expression, type }, evidence: [], mayAbort: true, type: type.computation, loc: expression.loc },
  type: type.computation,
  demand: noDemand,
});

const elaborateNamedCallee = (expression: NameValue, context: CheckContext): ElaboratedCallee => {
  const type = context.values.get(expression.name);
  if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
  if (type.kind === "thunk" && type === context.globals.get(expression.name)) {return { term: { ...expression, type }, type: type.computation, demand: noDemand };}
  if (type.kind === "thunk" && context.computations.has(expression.name)) {return calledParameter(expression, type);}
  return fail(expression.loc, "only a global function name or a computation parameter is called directly; force a thunk with '{force f}(...)'");
};

// A value callee is implicitly forced only when it names a global function that no local shadows.
const elaborateCallee = (expression: NameValue | Comput, context: CheckContext, checker: Checker): ElaboratedCallee => {
  if (expression.kind !== "name") {
    const callee = checker.comput(expression, { context, hint: undefined, tail: false });
    return { ...callee, type: callee.term.type };
  }
  return elaborateNamedCallee(expression, context);
};

const validateTypeArguments = (typeArguments: readonly Type[], scope: TypeScope): void => {
  for (const argument of typeArguments) {validateValueType(scope, argument, "type arguments must be value types");}
};

// The callee's function type at the call's type arguments.
const appliedFunction = (expression: Of<"call">, calleeType: Type, environment: Environment): FunctionType => {
  const applied = normalize(environment.aliases, instantiate(environment.aliases, calleeType, expression));
  if (applied.kind !== "function") {fail(expression.loc, "only a function can be applied");}
  if (applied.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `function expects ${applied.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  return applied;
};

// A call at an erased type parameter, a function expression's own, would put it in a cap type argument, which has no instantiation to name the cap's handler by.
const validateErasedEffects = (effects: readonly EffectReference[], context: CheckContext, loc: Loc): void => {
  for (const effect of effects) {requireNoErased({ ...effect, loc }, context.erased);}
};

// The callee's effects under the callee's own names, each demanded at the call's written type arguments and resolved in the caller's scope.
const calleeEvidence = (expression: Of<"call">, calleeType: Type, scene: { readonly context: CheckContext; readonly environment: Environment}): readonly Evidence[] => {
  const type = normalize(scene.environment.aliases, calleeType);
  const body = type.kind === "forall" ? type.body : type;
  if (body.kind !== "function") {return [];}
  const names = type.kind === "forall" ? type.parameters : [];
  const substitutions = new Map(names.map(({ name }, index): [string, Type] => [name, element(expression.typeArguments, index, expression.loc)]));
  return effectEvidence(scene.context, body.effects, substitutions);
};

const elaborateCall: ComputRule<"call"> = (expression) => ({ context }, checker) => {
  validateTypeArguments(expression.typeArguments, typeScope(checker.environment, context));
  const callee = elaborateCallee(expression.callee, context, checker);
  const declared = appliedFunction(expression, callee.type, checker.environment);
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: declared.parameters, loc: expression.loc }, checker);
  validateErasedEffects(declared.effects, context, expression.loc);
  const capabilities = callCapabilities(expression, declared.effects, context);
  const owed = requireEffects(capabilities.required, context, expression.loc);
  checkArguments(checker.environment, typedArguments.term, { parameters: declared.parameters, loc: expression.loc });
  requireAbortingCall(context, checker.environment, { aborts: declared.aborts, held: heldThunk(callee.term), arguments: typedArguments.term.map(({ type }) => type), effects: declared.effects, capabilityArguments: expression.capabilityArguments, loc: expression.loc });
  return {
    term: { ...expression, callee: callee.term, capabilityArguments: capabilities.named, arguments: typedArguments.term, evidence: calleeEvidence(expression, callee.type, { context, environment: checker.environment }).map((entry) => capabilities.hand(entry)), mayAbort: declared.effects.length > 0, type: capabilities.result(declared.result) },
    demand: combineDemands([callee.demand, typedArguments.demand, owed]),
  };
};

export { elaborateCall };
export { elaboratePerform } from "#src/typing/perform.ts";

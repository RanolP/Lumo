import type { BundleTypeEntry, CapabilityInstance, CapabilityReference, Comput, EffectReference, Loc, NameValue, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, ComputRule, Elaborated, FunctionType, Of } from "#src/typing/elaboration.ts";
import type { TypedComput, TypedNameValue } from "#src/typing/typed.ts";
import { atAvailableEffects, checkArguments, elaborateArguments, typeScope } from "#src/typing/elaboration.ts";
import { capabilityEffect, effectSet } from "#src/effects/reference.ts";
import { capabilityKey, instantiate, normalize } from "#src/types/normalize.ts";
import { capabilityOperations, requireNoErased, validateValueType } from "#src/types/validate.ts";
import { combineDemands, demandCapability, noDemand, requireEffects } from "#src/effects/demand.ts";
import type { TypeScope } from "#src/types/validate.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

type NamedCapability = CapabilityReference & { readonly name: string };

interface ElaboratedCallee extends Elaborated<TypedNameValue | TypedComput> {
  // The computation type the callee is applied at: a forced global's computation, or the callee computation's own type.
  readonly type: Type;
}

// A value callee is implicitly forced only when it names a global function that no local shadows.
const elaborateCallee = (expression: NameValue | Comput, context: CheckContext, checker: Checker): ElaboratedCallee => {
  if (expression.kind !== "name") {
    const callee = checker.comput(expression, { context, hint: undefined, tail: false });
    return { ...callee, type: callee.term.type };
  }
  const type = context.values.get(expression.name);
  if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
  if (type.kind === "thunk" && type === context.globals.get(expression.name)) {return { term: { ...expression, type }, type: type.computation, demand: noDemand };}
  return fail(expression.loc, "only a global function name is forced implicitly; force a thunk with '{force f}(...)'");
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

const isNamedCapability = (effect: EffectReference): effect is NamedCapability => effect.kind === "capability" && effect.name !== undefined;

const checkCapabilityArgument = (parameter: NamedCapability, expression: Of<"call">, context: CheckContext): void => {
  const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
  if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
  const capability = context.capabilities.get(argument.capability);
  if (capability === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
  if (capabilityKey(context.aliases, capability) !== capabilityKey(context.aliases, parameter)) {
    fail(argument.loc, `capability '${argument.capability}' has type ${describeCapability(capability)}, expected ${describeCapability(parameter)}`);
  }
};

// Each named capability parameter receives a capability variable bound to the same capability.
const checkCapabilityArguments = (expression: Of<"call">, named: readonly NamedCapability[], context: CheckContext): void => {
  if (named.length !== expression.capabilityArguments.length) {
    fail(expression.loc, `function expects ${named.length} named capability argument(s), found ${expression.capabilityArguments.length}`);
  }
  for (const parameter of named) {checkCapabilityArgument(parameter, expression, context);}
};

// A call at an erased type parameter, a function expression's own, would put it in a cap type argument, which has no instantiation to name the cap's handler by.
const validateErasedEffects = (effects: readonly EffectReference[], context: CheckContext, loc: Loc): void => {
  for (const effect of effects.filter((candidate) => candidate.kind === "capability")) {requireNoErased({ ...effect, loc }, context.erased);}
};

const elaborateCall: ComputRule<"call"> = (expression) => ({ context }, checker) => {
  validateTypeArguments(expression.typeArguments, typeScope(checker.environment, context));
  const callee = elaborateCallee(expression.callee, context, checker);
  const declared = appliedFunction(expression, callee.type, checker.environment);
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: declared.parameters, loc: expression.loc }, checker);
  const instantiated = atAvailableEffects(checker.environment, declared, { context, loc: expression.loc });
  validateErasedEffects(instantiated.effects, context, expression.loc);
  const owed = requireEffects(instantiated.effects, context, expression.loc);
  checkCapabilityArguments(expression, instantiated.effects.filter((effect) => isNamedCapability(effect)), context);
  checkArguments(checker.environment, typedArguments.term, { parameters: instantiated.parameters, loc: expression.loc });
  return {
    term: { ...expression, callee: callee.term, arguments: typedArguments.term, mayAbort: instantiated.effects.length > 0, type: instantiated.result },
    demand: combineDemands([callee.demand, typedArguments.demand, owed]),
  };
};

// The cap instance a perform names, directly or through a capability variable, with its operations at the instance's type arguments.
interface Performed {
  readonly capability: string;
  readonly instance: CapabilityInstance;
  readonly viaVariable: boolean;
  readonly entries: readonly BundleTypeEntry[];
}

const performedCapability = (expression: Of<"perform">, context: CheckContext, environment: Environment): Performed => {
  const variable = context.capabilities.get(expression.capability);
  if (variable !== undefined && expression.args !== undefined) {
    fail(expression.loc, `capability variable '${expression.capability}' already names its cap instance; perform through it without type arguments`);
  }
  const instance = variable ?? expression;
  const entries = capabilityOperations(typeScope(environment, context), instance);
  return { capability: describeCapability(instance), instance, viaVariable: variable !== undefined, entries };
};

const operationType = (expression: Of<"perform">, performed: Performed, environment: Environment): FunctionType => {
  const effect = performed.entries.find(({ tag }) => tag === expression.tag)?.type;
  if (effect === undefined) {fail(expression.loc, `capability '${performed.capability}' has no operation '${expression.tag}'`);}
  const operation = normalize(environment.aliases, instantiate(environment.aliases, effect, { typeArguments: [], loc: expression.loc }));
  if (operation.kind !== "function") {fail(expression.loc, "a polymorphic effect requires explicit type arguments");}
  if (operation.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `operation '${performed.capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  return operation;
};

// A capability variable stands for a capability passed in by name, so only a direct perform draws on the effect set.
const elaboratePerform: ComputRule<"perform"> = (expression) => ({ context }, checker) => {
  const performed = performedCapability(expression, context, checker.environment);
  const { capability } = performed;
  const used = performed.viaVariable ? noDemand : demandCapability(context, { ...capabilityEffect(performed.instance), loc: expression.loc }, { loc: expression.loc, message: `capability '${capability}' is not available` });
  const operation = operationType(expression, performed, checker.environment);
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: operation.parameters, loc: expression.loc }, checker);
  const instantiated = atAvailableEffects(checker.environment, operation, { context, loc: expression.loc });
  const owed = requireEffects(instantiated.effects, context, expression.loc);
  checkArguments(checker.environment, typedArguments.term, { parameters: instantiated.parameters, loc: expression.loc });
  return {
    term: {
      ...expression,
      ...(performed.viaVariable ? {} : { slot: capabilityKey(checker.environment.aliases, performed.instance) }),
      arguments: typedArguments.term,
      operationEffects: instantiated.effects,
      operationSlots: [...effectSet(checker.environment.aliases, instantiated.effects).keys()],
      mayAbort: true,
      type: instantiated.result,
    },
    demand: combineDemands([used, typedArguments.demand, owed]),
  };
};

export { elaborateCall, elaboratePerform };

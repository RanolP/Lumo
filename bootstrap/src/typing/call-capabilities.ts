import type { CapabilityArgument, CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import { isUnnamedCapability, resolve } from "#src/effects/demand.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { TypedCapabilityArgument } from "#src/typing/typed.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

interface CapabilitySite {
  readonly loc: Loc;
  readonly capabilityArguments: readonly CapabilityArgument[];
}

type NamedCapability = CapabilityReference & { readonly name: string };

const isNamedCapability = (effect: EffectReference): effect is NamedCapability => effect.name !== undefined;

const argumentEvidence = (argument: CapabilityArgument, context: CheckContext): string => {
  const variable = context.capabilities.get(argument.capability);
  const key = variable !== undefined && !("name" in variable && variable.name !== undefined) ? capabilityKey(context.aliases, variable) : argument.capability;
  return resolve(context, key);
};

const checkCapabilityArgument = (parameter: NamedCapability, expression: CapabilitySite, context: CheckContext): TypedCapabilityArgument => {
  const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
  if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
  const capability = context.capabilities.get(argument.capability);
  if (capability === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
  if (capabilityKey(context.aliases, capability) !== capabilityKey(context.aliases, parameter)) {
    fail(argument.loc, `capability '${argument.capability}' has type ${describeCapability(capability)}, expected ${describeCapability(parameter)}`);
  }
  return { ...argument, evidence: argumentEvidence(argument, context), parameter: true };
};

// Each named capability parameter receives a capability variable bound to the same capability.
const checkCapabilityArguments = (expression: CapabilitySite, named: readonly NamedCapability[], context: CheckContext): readonly TypedCapabilityArgument[] => {
  if (named.length !== expression.capabilityArguments.length) {
    fail(expression.loc, `function expects ${named.length} named capability argument(s), found ${expression.capabilityArguments.length}`);
  }
  return named.map((parameter) => checkCapabilityArgument(parameter, expression, context));
};

// An unnamed requirement `{Log}` is the name `Log`: a call may hand it a capability variable, `{Log: l}`, which fills it in place of the caller's own `Log`.
interface Handed {
  readonly key: string;
  readonly argument: CapabilityArgument;
}

const handedRequirements = (expression: CapabilitySite, effects: readonly EffectReference[], context: CheckContext): readonly Handed[] => expression.capabilityArguments.flatMap((argument): Handed[] => {
  const required = effects.filter((effect) => isUnnamedCapability(effect)).find((effect) => describeCapability(effect) === argument.name);
  if (required === undefined) {return [];}
  const variable = context.capabilities.get(argument.capability);
  if (variable === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
  const key = capabilityKey(context.aliases, required);
  if (capabilityKey(context.aliases, variable) !== key) {fail(argument.loc, `capability '${argument.capability}' has type ${describeCapability(variable)}, expected ${describeCapability(required)}`);}
  return [{ key, argument }];
});

interface CallCapabilities {
  // The arguments that travel to the callee as capability parameters, each with the evidence it resolves to.
  readonly arguments: readonly TypedCapabilityArgument[];
  // The requirements the caller's own scope must still fill.
  readonly required: readonly EffectReference[];
  // Resolve supplied requirements after substituting the callee or operation's type arguments.
  readonly context: CheckContext;
}

const rejectDuplicateArguments = (expression: CapabilitySite): void => {
  const seen = new Set<string>();
  for (const argument of expression.capabilityArguments) {
    if (seen.has(argument.name)) {fail(argument.loc, `capability argument '${argument.name}' is passed twice`);}
    seen.add(argument.name);
  }
};

const callCapabilities = (expression: CapabilitySite, effects: readonly EffectReference[], context: CheckContext): CallCapabilities => {
  rejectDuplicateArguments(expression);
  const handed = handedRequirements(expression, effects, context);
  const handedNames = new Set(handed.map(({ argument }) => argument.name));
  const own = { ...expression, capabilityArguments: expression.capabilityArguments.filter(({ name }) => !handedNames.has(name)) };
  const named = checkCapabilityArguments(own, effects.filter((effect) => isNamedCapability(effect)), context);
  return { arguments: [...named, ...handed.map(({ argument }) => ({ ...argument, evidence: argumentEvidence(argument, context), parameter: false }))], required: effects.filter((effect) => !(isUnnamedCapability(effect) && handedNames.has(describeCapability(effect)))), context: { ...context, evidence: new Map([...context.evidence, ...handed.map(({ key, argument }): [string, string] => [key, argumentEvidence(argument, context)])]) } };
};

export { callCapabilities };

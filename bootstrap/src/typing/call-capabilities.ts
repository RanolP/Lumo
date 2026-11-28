import type { CapabilityArgument, CapabilityReference, EffectReference, Type } from "#src/syntax.ts";
import { isUnnamedCapability, resolve } from "#src/effects/demand.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { Of } from "#src/typing/elaboration.ts";
import type { TypedCapabilityArgument } from "#src/typing/typed.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { renameCaptures } from "#src/types/equivalence.ts";

type NamedCapability = CapabilityReference & { readonly name: string };

const isNamedCapability = (effect: EffectReference): effect is NamedCapability => effect.kind === "capability" && effect.name !== undefined;

const checkCapabilityArgument = (parameter: NamedCapability, expression: Of<"call">, context: CheckContext): TypedCapabilityArgument => {
  const argument = expression.capabilityArguments.find(({ name }) => name === parameter.name);
  if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
  const capability = context.capabilities.get(argument.capability);
  if (capability === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
  if (capabilityKey(context.aliases, capability) !== capabilityKey(context.aliases, parameter)) {
    fail(argument.loc, `capability '${argument.capability}' has type ${describeCapability(capability)}, expected ${describeCapability(parameter)}`);
  }
  return { ...argument, evidence: resolve(context, argument.capability) };
};

// Each named capability parameter receives a capability variable bound to the same capability.
const checkCapabilityArguments = (expression: Of<"call">, named: readonly NamedCapability[], context: CheckContext): readonly TypedCapabilityArgument[] => {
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

const handedRequirements = (expression: Of<"call">, effects: readonly EffectReference[], context: CheckContext): readonly Handed[] => expression.capabilityArguments.flatMap((argument): Handed[] => {
  const required = effects.filter((effect) => isUnnamedCapability(effect)).find((effect) => effect.capability === argument.name);
  if (required === undefined) {return [];}
  const variable = context.capabilities.get(argument.capability);
  if (variable === undefined) {fail(argument.loc, `unknown capability variable '${argument.capability}'`);}
  const key = capabilityKey(context.aliases, required);
  if (capabilityKey(context.aliases, variable) !== key) {fail(argument.loc, `capability '${argument.capability}' has type ${describeCapability(variable)}, expected ${describeCapability(required)}`);}
  return [{ key, argument }];
});

const handedEvidence = (entry: Evidence, handed: readonly Handed[], context: CheckContext): Evidence => {
  const found = handed.find(({ key }) => key === entry.key);
  return found === undefined ? entry : { key: entry.key, evidence: resolve(context, found.argument.capability) };
};

interface CallCapabilities {
  // The arguments that travel to the callee as capability parameters, each with the evidence it resolves to.
  readonly named: readonly TypedCapabilityArgument[];
  // The requirements the caller's own scope must still fill.
  readonly required: readonly EffectReference[];
  // A callee evidence entry, replaced by the argument that fills its requirement.
  readonly hand: (entry: Evidence) => Evidence;
  // The call's result type, at the caller's names for the callee's formal capability names.
  readonly result: (type: Type) => Type;
}

const callCapabilities = (expression: Of<"call">, effects: readonly EffectReference[], context: CheckContext): CallCapabilities => {
  const handed = handedRequirements(expression, effects, context);
  const handedNames = new Set(handed.map(({ argument }) => argument.name));
  const own = { ...expression, capabilityArguments: expression.capabilityArguments.filter(({ name }) => !handedNames.has(name)) };
  const named = checkCapabilityArguments(own, effects.filter((effect) => isNamedCapability(effect)), context);
  return { named, required: effects.filter((effect) => !(isUnnamedCapability(effect) && handedNames.has(effect.capability))), hand: (entry) => handedEvidence(entry, handed, context), result: (type) => renameCaptures(type, new Map([...named, ...handed.map(({ argument }) => argument)].map(({ name, capability }) => [name, capability]))) };
};

export { callCapabilities };

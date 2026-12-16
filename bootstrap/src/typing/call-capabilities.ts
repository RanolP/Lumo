import type { CapabilityArgument, CapabilityReference, Capture, EffectReference, Loc } from "#src/syntax.ts";
import { argumentName, fillsEffect, variableName } from "#src/effects/arguments.ts";
import { capabilityId, instanceFills } from "#src/types/equivalence.ts";
import { isUnnamedCapability, resolve } from "#src/effects/demand.ts";
import type { CapabilityVariable } from "#src/effects/variables.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EvidenceSource } from "#src/effects/evidence.ts";
import type { TypedCapabilityArgument } from "#src/typing/typed.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { variableCapture } from "#src/syntax.ts";
import { variableId } from "#src/effects/variables.ts";

interface CapabilitySite {
  readonly loc: Loc;
  readonly capabilityArguments: readonly CapabilityArgument[];
}

type NamedCapability = CapabilityReference & { readonly name: string };

const isNamedCapability = (effect: EffectReference): effect is NamedCapability => effect.name !== undefined;

// The variable an argument hands.
const handedBy = (argument: CapabilityArgument, context: CheckContext): CapabilityVariable => {
  const variable = context.capabilities.get(variableId(context.aliases, argument.variable));
  if (variable === undefined) {fail(argument.loc, `unknown capability variable '${variableName(argument)}'`);}
  return variable;
};

const argumentEvidence = (argument: CapabilityArgument, context: CheckContext): EvidenceSource => {
  handedBy(argument, context);
  return resolve(context, argument.variable);
};

const checkCapabilityArgument = (parameter: NamedCapability, expression: CapabilitySite, context: CheckContext): TypedCapabilityArgument => {
  const argument = expression.capabilityArguments.find((candidate) => fillsEffect(context.aliases, candidate, parameter));
  if (argument === undefined) {fail(expression.loc, `missing named capability argument '${parameter.name}'`);}
  const capability = handedBy(argument, context);
  if (!instanceFills(context.aliases, capability, parameter)) {
    fail(argument.loc, `capability '${variableName(argument)}' has type ${describeCapability(capability)}, expected ${describeCapability(parameter)}`);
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
  // The requirement's number (capabilityId).
  readonly id: number;
  readonly argument: CapabilityArgument;
}

// A call hands an unnamed requirement by its instance, which carries no locality, as the cap's identity does not
// (capabilityId).
const handedRequirements = (expression: CapabilitySite, effects: readonly EffectReference[], context: CheckContext): readonly Handed[] => expression.capabilityArguments.flatMap((argument): Handed[] => {
  const required = effects.filter((effect) => isUnnamedCapability(effect)).find((effect) => fillsEffect(context.aliases, argument, effect));
  if (required === undefined) {return [];}
  const variable = handedBy(argument, context);
  if (!instanceFills(context.aliases, variable, required)) {fail(argument.loc, `capability '${variableName(argument)}' has type ${describeCapability(variable)}, expected ${describeCapability(required)}`);}
  return [{ id: capabilityId(context.aliases, required), argument }];
});

interface CallCapabilities {
  // The arguments that travel to the callee as capability parameters, each with the evidence it resolves to.
  readonly arguments: readonly TypedCapabilityArgument[];
  // The requirements the caller's own scope must still fill.
  readonly required: readonly EffectReference[];
  // Resolve supplied requirements after substituting the callee or operation's type arguments.
  readonly context: CheckContext;
  // What the handlers of the capabilities handed in place of requirements hold: the callee may perform through one and
  // Return the result, so the call's result is local to them too (perform.ts).
  readonly held: readonly Capture[];
}

const rejectDuplicateArguments = (expression: CapabilitySite, context: CheckContext): void => {
  const seen = new Set<number>();
  for (const argument of expression.capabilityArguments) {
    const id = capabilityId(context.aliases, argument.target);
    if (seen.has(id)) {fail(argument.loc, `capability argument '${argumentName(argument)}' is passed twice`);}
    seen.add(id);
  }
};

const callCapabilities = (expression: CapabilitySite, effects: readonly EffectReference[], context: CheckContext): CallCapabilities => {
  rejectDuplicateArguments(expression, context);
  const handed = handedRequirements(expression, effects, context);
  const handedArguments = new Set(handed.map(({ argument }) => argument));
  const handedIds = new Set(handed.map(({ id }) => id));
  const own = { ...expression, capabilityArguments: expression.capabilityArguments.filter((argument) => !handedArguments.has(argument)) };
  const named = checkCapabilityArguments(own, effects.filter((effect) => isNamedCapability(effect)), context);
  return { arguments: [...named, ...handed.map(({ argument }) => ({ ...argument, evidence: argumentEvidence(argument, context), parameter: false }))], required: effects.filter((effect) => !(isUnnamedCapability(effect) && handedIds.has(capabilityId(context.aliases, effect)))), held: handed.flatMap(({ argument }) => handedBy(argument, context).handlerCaptures ?? []), context: { ...context, evidence: new Map([...context.evidence, ...handed.map(({ id, argument }): [number, EvidenceSource] => [id, argumentEvidence(argument, context)])]) } };
};

// The variable that fills the effect at a call: the one an argument hands it, else the one the requirement names.
const handedVariable = (context: CheckContext, handed: readonly CapabilityArgument[], effect: Readonly<EffectReference>): Capture => {
  const argument = handed.find((candidate) => fillsEffect(context.aliases, candidate, effect));
  if (argument !== undefined) { return variableCapture(argument.variable); }
  return effect.name === undefined ? variableCapture(effect) : { kind: "variable", name: effect.name, loc: effect.loc };
};

export { callCapabilities, handedVariable };

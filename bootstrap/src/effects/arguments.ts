import type { CapabilityArgument, CapabilityInstance, EffectReference, Loc } from "#src/syntax.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";

// The name the argument's target goes by: a named effect's name, or an unnamed effect's written instance.
const argumentName = (argument: Readonly<CapabilityArgument>): string => describeCapability(argument.target);

// The name of the capability variable the argument hands.
const variableName = (argument: Readonly<CapabilityArgument>): string => describeCapability(argument.variable);

// A capability variable named by the name: an identifier, as a named effect's variable is.
const namedInstance = (name: string, loc: Loc): CapabilityInstance => ({ capability: name, loc });

// Whether the argument fills the effect: a named effect by its name, an unnamed one by its instance, which carries no
// Locality (capabilityKey).
const fillsEffect = (aliases: Aliases, argument: Readonly<CapabilityArgument>, effect: Readonly<EffectReference>): boolean => {
  if (effect.name !== undefined) { return argument.target.args === undefined && argument.target.capability === effect.name; }
  return capabilityKey(aliases, argument.target) === capabilityKey(aliases, effect);
};

// The effect's instance, without its name.
const effectInstance = (effect: Readonly<EffectReference>, loc: Loc): CapabilityInstance => ({ capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args }, loc });

// The variable a name stands for where the effect is handed: the effect's own variable when the name is its written
// Instance, else the variable of that name.
const variableOf = (name: string, effect: Readonly<EffectReference>, loc: Loc): CapabilityInstance => name === describeCapability(effect) ? effectInstance(effect, loc) : namedInstance(name, loc);

// The argument handing the variable to the effect: a named effect's target is its name, an unnamed one's its instance.
const argumentFor = (effect: Readonly<EffectReference>, variable: CapabilityInstance, loc: Loc): CapabilityArgument => ({ target: effect.name === undefined ? { capability: effect.capability, ...effect.args === undefined ? {} : { args: effect.args }, loc } : namedInstance(effect.name, loc), variable, loc });

export { argumentFor, argumentName, effectInstance, fillsEffect, namedInstance, variableName, variableOf };

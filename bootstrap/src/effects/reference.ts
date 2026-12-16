import type { CapabilityInstance, CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { sameEffect } from "#src/types/normalize.ts";

// A cap instance as an unnamed effect, such as one a handler implements or a direct perform draws on.
const capabilityEffect = (instance: CapabilityInstance, loc: Loc = instance.loc): CapabilityReference => ({ kind: "capability", capability: instance.capability, ...(instance.args === undefined ? {} : { args: instance.args }), loc });

const covers = (aliases: Aliases, set: readonly EffectReference[], effect: EffectReference): boolean => set.some((candidate) => sameEffect(aliases, effect, candidate));

// Named capability parameters are laid out by name, so two sets of them assign only when equal; an unnamed capability stands for whatever the caller has, so a set with one keeps the subset rule.
const effectsAssignable = (aliases: Aliases, source: readonly EffectReference[], target: readonly EffectReference[]): boolean => {
  if (!source.every((effect) => covers(aliases, target, effect))) {return false;}
  const open = [...source, ...target].some((effect) => effect.name === undefined);
  return open || target.every((effect) => covers(aliases, source, effect));
};

// Whether two effect sets are one set: each covers every effect of the other, whatever their order and repeats.
const sameEffects = (aliases: Aliases, left: readonly EffectReference[], right: readonly EffectReference[]): boolean => left.every((effect) => covers(aliases, right, effect)) && right.every((effect) => covers(aliases, left, effect));

export { capabilityEffect, effectsAssignable, sameEffects };

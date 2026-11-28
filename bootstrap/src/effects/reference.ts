import type { CapabilityInstance, CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import { capabilityKey, sameEffect } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";

// A cap instance as an unnamed effect, such as one a handler implements or a direct perform draws on.
const capabilityEffect = (instance: CapabilityInstance, loc: Loc = instance.loc): CapabilityReference => ({ kind: "capability", capability: instance.capability, ...(instance.args === undefined ? {} : { args: instance.args }), loc });

// The effect set's unnamed caps, by identity.
const effectSet = (aliases: Aliases, effects: readonly EffectReference[]): Readonly<ReadonlyMap<string, CapabilityReference>> => new Map(effects.flatMap((effect): [string, CapabilityReference][] => effect.kind === "row" || effect.name !== undefined ? [] : [[capabilityKey(aliases, effect), effect]]));

const effectRowSet = (effects: readonly EffectReference[]): Readonly<ReadonlySet<string>> => new Set(effects.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));

// The cap instance each capability parameter stands for, by its name; the shorthand `{Log}` is `{Log: Log}`.
const capabilityMap = (effects: readonly EffectReference[]): Readonly<ReadonlyMap<string, CapabilityInstance>> => new Map(effects.flatMap((effect): [string, CapabilityInstance][] => effect.kind === "row" ? [] : [[effect.name ?? effect.capability, effect]]).toReversed());

const covers = (aliases: Aliases, set: readonly EffectReference[], effect: EffectReference): boolean => set.some((candidate) => sameEffect(aliases, effect, candidate));

// Named capability parameters are laid out by name, so two sets of them assign only when equal; an unnamed capability or a row stands for whatever the caller has, so a set with either keeps the subset rule.
const effectsAssignable = (aliases: Aliases, source: readonly EffectReference[], target: readonly EffectReference[]): boolean => {
  if (!source.every((effect) => covers(aliases, target, effect))) {return false;}
  const open = [...source, ...target].some((effect) => effect.kind === "row" || effect.name === undefined);
  return open || target.every((effect) => covers(aliases, source, effect));
};

export { capabilityEffect, capabilityMap, effectRowSet, effectSet, effectsAssignable };

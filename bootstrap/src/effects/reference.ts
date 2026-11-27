import type { CapabilityInstance, CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import { capabilityKey, sameEffect } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";

// A cap instance as an unnamed effect, such as one a handler implements or a direct perform draws on.
export const capabilityEffect = (instance: CapabilityInstance, loc: Loc = instance.loc): CapabilityReference => ({ kind: "capability", capability: instance.capability, ...(instance.args === undefined ? {} : { args: instance.args }), loc });

// The effect set's unnamed caps, by identity.
export const effectSet = (aliases: Aliases, effects: readonly EffectReference[]): Readonly<ReadonlyMap<string, CapabilityReference>> => new Map(effects.flatMap((effect): [string, CapabilityReference][] => effect.kind === "row" || effect.name !== undefined ? [] : [[capabilityKey(aliases, effect), effect]]));

export const effectRowSet = (effects: readonly EffectReference[]): Readonly<ReadonlySet<string>> => new Set(effects.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));

// The cap instance each named capability parameter stands for, by its name.
export const capabilityMap = (effects: readonly EffectReference[]): Readonly<ReadonlyMap<string, CapabilityInstance>> => new Map(effects.flatMap((effect): [string, CapabilityInstance][] => effect.kind === "row" || effect.name === undefined ? [] : [[effect.name, effect]]));

export const effectsAssignable = (aliases: Aliases, source: readonly EffectReference[], target: readonly EffectReference[]): boolean => source.every((effect) => target.some((candidate) => sameEffect(aliases, effect, candidate)));

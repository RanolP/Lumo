import type { CapabilityReference, EffectReference } from "#src/syntax.ts";
import type { Capabilities } from "#src/types/declarations.ts";
import { fail } from "#src/diagnostic.ts";

export const effectSet = (effects: readonly EffectReference[]): Readonly<ReadonlySet<string>> => new Set(effects.flatMap((effect) => effect.kind === "row" || effect.name !== undefined ? [] : [effect.capability]));

export const effectRowSet = (effects: readonly EffectReference[]): Readonly<ReadonlySet<string>> => new Set(effects.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));

export const capabilityMap = (effects: readonly EffectReference[]): Readonly<ReadonlyMap<string, string>> => new Map(effects.flatMap((effect) => effect.kind === "row" || effect.name === undefined ? [] : [[effect.name, effect.capability]]));

export const sameEffect = (source: EffectReference, target: EffectReference): boolean => {
  if (source.kind === "row") {return target.kind === "row" && source.row === target.row;}
  return target.kind === "capability" && source.capability === target.capability && source.name === target.name;
};

export const effectsAssignable = (source: readonly EffectReference[], target: readonly EffectReference[]): boolean => source.every((effect) => target.some((candidate) => sameEffect(effect, candidate)));

export const validateEffects = (capabilities: Capabilities, effects: readonly EffectReference[]): void => {
  const names = new Set<string>();
  for (const effect of effects.filter((item): item is CapabilityReference => item.kind === "capability")) {
    const key = effect.name ?? effect.capability;
    if (names.has(key)) {fail(effect.loc, `duplicate capability '${key}'`);}
    names.add(key);
    if (!capabilities.has(effect.capability)) {fail(effect.loc, `unknown capability '${effect.capability}'`);}
  }
};

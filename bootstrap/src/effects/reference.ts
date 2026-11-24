import type { BundleTypeEntry, EffectReference } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";

export const effectSet = (effects: readonly EffectReference[]): Set<string> => new Set(effects.flatMap((effect) => effect.kind === "row" || effect.name !== undefined ? [] : [effect.capability]));

export const effectRowSet = (effects: readonly EffectReference[]): Set<string> => new Set(effects.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));

export const capabilityMap = (effects: readonly EffectReference[]): Map<string, string> => new Map(effects.flatMap((effect) => effect.kind === "row" || effect.name === undefined ? [] : [[effect.name, effect.capability]]));

export const sameEffect = (source: EffectReference, target: EffectReference): boolean => {
  if (source.kind === "row") {return target.kind === "row" && source.row === target.row;}
  return target.kind === "capability" && source.capability === target.capability && source.name === target.name;
};

export const effectsAssignable = (source: readonly EffectReference[], target: readonly EffectReference[]): boolean => source.every((effect) => target.some((candidate) => sameEffect(effect, candidate)));

export const validateEffects = (capabilities: ReadonlyMap<string, readonly BundleTypeEntry[]>, effects: readonly EffectReference[]): void => {
  const names = new Set<string>();
  for (const effect of effects) {
    if (effect.kind === "row") {continue;}
    const key = effect.name ?? effect.capability;
    if (names.has(key)) {fail(effect.loc, `duplicate capability '${key}'`);}
    names.add(key);
    if (!capabilities.has(effect.capability)) {fail(effect.loc, `unknown capability '${effect.capability}'`);}
  }
};

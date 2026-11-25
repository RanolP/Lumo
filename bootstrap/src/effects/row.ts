import type { CapabilityReference, EffectReference, EffectRowReference, Loc, Type } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { fail } from "#src/diagnostic.ts";
import { sameEffect } from "#src/effects/reference.ts";

// Applies `map` to every effect set in a type, including an alias's effect set argument.
const mapEffectSets = (type: Type, map: (effects: readonly EffectReference[]) => readonly EffectReference[]): Type => {
  const visit = (item: Type): Type => mapEffectSets(item, map);
  switch (type.kind) {
    case "tag": { return type;
    }
    case "name": { return { ...type, args: type.args.map(visit), ...(type.effectArgs === undefined ? {} : { effectArgs: map(type.effectArgs) }) };
    }
    case "tuple":
    case "union": { return { ...type, items: type.items.map(visit) };
    }
    case "mu": { return { ...type, body: visit(type.body) };
    }
    case "thunk": { return { ...type, effects: map(type.effects), computation: visit(type.computation) };
    }
    case "return": { return { ...type, value: visit(type.value) };
    }
    case "function": { return { ...type, effects: map(type.effects), parameters: type.parameters.map(visit), result: visit(type.result) };
    }
    case "forall": { return { ...type, body: visit(type.body) };
    }
    case "bundle": { return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) };
    }
    case "handler": { return { ...type, effects: map(type.effects), result: visit(type.result) };
    }
  }
};

export const availableEffects = (context: CheckContext, loc: Loc): EffectReference[] => [
  ...[...context.effects].map((capability): CapabilityReference => ({ kind: "capability", capability, loc })),
  ...[...context.effectRows].map((row): EffectRowReference => ({ kind: "row", row, loc })),
];

export const includeRowRequirements = (effects: readonly EffectReference[], requirements: ReadonlySet<string>, loc: Loc): readonly EffectReference[] => {
  if (!effects.some((effect) => effect.kind === "row")) {return effects;}
  const missing = [...requirements]
    .filter((capability) => !effects.some((effect) => effect.kind === "capability" && effect.capability === capability && effect.name === undefined))
    .map((capability): CapabilityReference => ({ kind: "capability", capability, loc }));
  return effects.flatMap((effect) => effect.kind === "row" ? [...missing, effect] : [effect]);
};

export const instantiateEffectRows = (type: Type, available: readonly EffectReference[]): Type => mapEffectSets(type, (items) => {
  const explicit = items.filter((effect): effect is CapabilityReference => effect.kind === "capability");
  const remainder = available.filter((candidate) => candidate.kind === "row" || !explicit.some((effect) => effect.capability === candidate.capability && effect.name === candidate.name));
  return items.flatMap((effect) => effect.kind === "row" ? remainder : [effect]);
});

export const effectRowsOf = (type: Type): Set<string> => {
  const rows = new Set<string>();
  mapEffectSets(type, (items) => {
    for (const effect of items) {if (effect.kind === "row") {rows.add(effect.row);}}
    return items;
  });
  return rows;
};

// Replaces row variables by effect sets; the result is a set, so an effect the body already lists is not repeated.
export const substituteEffectRows = (type: Type, substitutions: ReadonlyMap<string, readonly EffectReference[]>): Type => mapEffectSets(type, (items) => {
  if (!items.some((effect) => effect.kind === "row" && substitutions.has(effect.row))) {return items;}
  const merged: EffectReference[] = [];
  for (const effect of items.flatMap((item) => item.kind === "row" ? substitutions.get(item.row) ?? [item] : [item])) {
    if (!merged.some((candidate) => sameEffect(candidate, effect))) {merged.push(effect);}
  }
  return merged;
});

export const requireEffects = (required: readonly EffectReference[], context: CheckContext, loc: Loc): void => {
  for (const effect of required) {
    if (effect.kind === "row") {
      if (!context.effectRows.has(effect.row)) {fail(loc, `effect row '..${effect.row}' required by call is not available`);}
      continue;
    }
    if (effect.name !== undefined) {continue;}
    if (!context.effects.has(effect.capability)) {
      if (context.effectRows.size === 0) {fail(loc, `capability '${effect.capability}' required by call is not available`);}
      context.rowRequirements.add(effect.capability);
    }
    if (!context.handledEffects?.has(effect.capability)) {context.inferredEffects?.set(effect.capability, effect);}
  }
};

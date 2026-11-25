import type { CapabilityReference, EffectReference, EffectRowReference, Loc, Type } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { fail } from "#src/diagnostic.ts";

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

export const instantiateEffectRows = (type: Type, available: readonly EffectReference[]): Type => {
  const effects = (items: readonly EffectReference[]): EffectReference[] => {
    const explicit = items.filter((effect): effect is CapabilityReference => effect.kind === "capability");
    const remainder = available.filter((candidate) => candidate.kind === "row" || !explicit.some((effect) => effect.capability === candidate.capability && effect.name === candidate.name));
    return items.flatMap((effect) => effect.kind === "row" ? remainder : [effect]);
  };
  switch (type.kind) {
    case "tag":
    case "name": { return type;
    }
    case "tuple":
    case "union": { return { ...type, items: type.items.map((item) => instantiateEffectRows(item, available)) };
    }
    case "mu": { return { ...type, body: instantiateEffectRows(type.body, available) };
    }
    case "thunk": { return { ...type, effects: effects(type.effects), computation: instantiateEffectRows(type.computation, available) };
    }
    case "return": { return { ...type, value: instantiateEffectRows(type.value, available) };
    }
    case "function": { return {
      ...type,
      effects: effects(type.effects),
      parameters: type.parameters.map((parameter) => instantiateEffectRows(parameter, available)),
      result: instantiateEffectRows(type.result, available),
    };
    }
    case "forall": { return { ...type, body: instantiateEffectRows(type.body, available) };
    }
    case "bundle": { return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: instantiateEffectRows(entry.type, available) })) };
    }
    case "handler": { return { ...type, effects: effects(type.effects), result: instantiateEffectRows(type.result, available) };
    }
  }
};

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

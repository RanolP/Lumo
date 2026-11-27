import type { CapabilityReference, Cases, EffectReference, EffectRowReference, Loc, Type } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import { dispatch } from "#src/syntax.ts";
import { sameEffect } from "#src/effects/reference.ts";

type EffectSetMap = (effects: readonly EffectReference[]) => readonly EffectReference[];

type Visit = (type: Type) => Type;

const mappingEffectSets: Cases<Type, (map: EffectSetMap, visit: Visit) => Type> = {
  tag: (type) => () => type,
  name: (type) => (map, visit) => ({ ...type, args: type.args.map(visit), ...(type.effectArgs === undefined ? {} : { effectArgs: map(type.effectArgs) }) }),
  tuple: (type) => (_map, visit) => ({ ...type, items: type.items.map(visit) }),
  union: (type) => (_map, visit) => ({ ...type, items: type.items.map(visit) }),
  mu: (type) => (_map, visit) => ({ ...type, body: visit(type.body) }),
  thunk: (type) => (map, visit) => ({ ...type, effects: map(type.effects), computation: visit(type.computation) }),
  return: (type) => (_map, visit) => ({ ...type, value: visit(type.value) }),
  function: (type) => (map, visit) => ({ ...type, effects: map(type.effects), parameters: type.parameters.map(visit), result: visit(type.result) }),
  forall: (type) => (_map, visit) => ({ ...type, body: visit(type.body) }),
  bundle: (type) => (_map, visit) => ({ ...type, entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) }),
  handler: (type) => (map, visit) => ({ ...type, effects: map(type.effects), result: visit(type.result) }),
};

// Applies `map` to every effect set in a type, including an alias's effect set argument.
const mapEffectSets = (type: Type, map: EffectSetMap): Type => dispatch(type, mappingEffectSets)(map, (item) => mapEffectSets(item, map));

const availableEffects = (context: CheckContext, loc: Loc): readonly EffectReference[] => [
  ...[...context.effects].map((capability): CapabilityReference => ({ kind: "capability", capability, loc })),
  ...[...context.effectRows].map((row): EffectRowReference => ({ kind: "row", row, loc })),
];

// A row-polymorphic owner lists the capabilities its row had to supply just before the row.
const includeRowRequirements = (effects: readonly EffectReference[], demand: EffectDemand, loc: Loc): readonly EffectReference[] => {
  if (!effects.some((effect) => effect.kind === "row")) {return effects;}
  const missing = [...new Set(demand.viaRow)]
    .filter((capability) => !effects.some((effect) => effect.kind === "capability" && effect.capability === capability && effect.name === undefined))
    .map((capability): CapabilityReference => ({ kind: "capability", capability, loc }));
  return effects.flatMap((effect) => effect.kind === "row" ? [...missing, effect] : [effect]);
};

const instantiateEffectRows = (type: Type, available: readonly EffectReference[]): Type => mapEffectSets(type, (items) => {
  const explicit = items.filter((effect): effect is CapabilityReference => effect.kind === "capability");
  const remainder = available.filter((candidate) => candidate.kind === "row" || !explicit.some((effect) => effect.capability === candidate.capability && effect.name === candidate.name));
  return items.flatMap((effect) => effect.kind === "row" ? remainder : [effect]);
});

const effectRowsOf = (type: Type): Readonly<ReadonlySet<string>> => {
  const rows = new Set<string>();
  mapEffectSets(type, (items) => {
    for (const effect of items) {if (effect.kind === "row") {rows.add(effect.row);}}
    return items;
  });
  return rows;
};

// Replaces row variables by effect sets; the result is a set, so an effect the body already lists is not repeated.
const substituteEffectRows = (type: Type, substitutions: Readonly<ReadonlyMap<string, readonly EffectReference[]>>): Type => mapEffectSets(type, (items) => {
  if (!items.some((effect) => effect.kind === "row" && substitutions.has(effect.row))) {return items;}
  const merged: EffectReference[] = [];
  for (const effect of items.flatMap((item) => item.kind === "row" ? substitutions.get(item.row) ?? [item] : [item])) {
    if (!merged.some((candidate) => sameEffect(candidate, effect))) {merged.push(effect);}
  }
  return merged;
});

export { availableEffects, effectRowsOf, includeRowRequirements, instantiateEffectRows, substituteEffectRows };

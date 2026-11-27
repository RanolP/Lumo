import type { CapabilityReference, EffectReference, EffectRowReference, Loc, Type } from "#src/syntax.ts";
import { effectIdentity, mapEffectSets, sameEffect } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EffectDemand } from "#src/effects/demand.ts";
import { capabilityEffect } from "#src/effects/reference.ts";

// The function or thunk whose effect set a row-polymorphic signature is completed for.
interface Owner {
  readonly aliases: Aliases;
  readonly loc: Loc;
}

const availableEffects = (context: CheckContext, loc: Loc): readonly EffectReference[] => [
  ...[...context.effects.values()].map((effect) => capabilityEffect(effect, loc)),
  ...[...context.effectRows].map((row): EffectRowReference => ({ kind: "row", row, loc })),
];

// A row-polymorphic owner lists the capabilities its row had to supply just before the row.
const includeRowRequirements = (effects: readonly EffectReference[], demand: EffectDemand, owner: Owner): readonly EffectReference[] => {
  if (!effects.some((effect) => effect.kind === "row")) {return effects;}
  const listed = new Set(effects.map((effect) => effectIdentity(owner.aliases, effect)));
  const missing: CapabilityReference[] = [];
  for (const { key, effect } of demand.viaRow) {
    if (!listed.has(`:${key}`)) {
      listed.add(`:${key}`);
      missing.push(capabilityEffect(effect, owner.loc));
    }
  }
  return effects.flatMap((effect) => effect.kind === "row" ? [...missing, effect] : [effect]);
};

const instantiateEffectRows = (aliases: Aliases, type: Type, available: readonly EffectReference[]): Type => mapEffectSets(type, (items) => {
  const explicit = items.filter((effect): effect is CapabilityReference => effect.kind === "capability");
  const remainder = available.filter((candidate) => candidate.kind === "row" || !explicit.some((effect) => sameEffect(aliases, effect, candidate)));
  return items.flatMap((effect) => effect.kind === "row" ? remainder : [effect]);
});

export { availableEffects, includeRowRequirements, instantiateEffectRows };

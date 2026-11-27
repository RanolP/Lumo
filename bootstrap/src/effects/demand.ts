import type { CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { fail } from "#src/diagnostic.ts";

// What a term needs from the effect set around it, reported up to the function or thunk that owns that set.
interface EffectDemand {
  // Capabilities outside the set, so its effect row must supply them, in use order; they join the owner's signature before the row.
  readonly viaRow: readonly string[];
  // Capabilities used outside every handler, in use order; a thunk without an expected type infers its effects from them.
  readonly unhandled: readonly CapabilityReference[];
}

// The diagnostic raised when a capability is outside the effect set and no row can supply it.
interface Unavailable {
  readonly loc: Loc;
  readonly message: string;
}

const noDemand: EffectDemand = { viaRow: [], unhandled: [] };

const combineDemands = (demands: readonly EffectDemand[]): EffectDemand => ({
  viaRow: demands.flatMap((demand) => demand.viaRow),
  unhandled: demands.flatMap((demand) => demand.unhandled),
});

const demandCapability = (context: CheckContext, effect: CapabilityReference, unavailable: Unavailable): EffectDemand => {
  const owedToRow = !context.effects.has(effect.capability);
  if (owedToRow && context.effectRows.size === 0) {fail(unavailable.loc, unavailable.message);}
  return { viaRow: owedToRow ? [effect.capability] : [], unhandled: context.handledEffects.has(effect.capability) ? [] : [effect] };
};

const demandEffect = (context: CheckContext, effect: EffectReference, loc: Loc): EffectDemand => {
  if (effect.kind === "row") {
    if (!context.effectRows.has(effect.row)) {fail(loc, `effect row '..${effect.row}' required by call is not available`);}
    return noDemand;
  }
  if (effect.name !== undefined) {return noDemand;}
  return demandCapability(context, effect, { loc, message: `capability '${effect.capability}' required by call is not available` });
};

const requireEffects = (required: readonly EffectReference[], context: CheckContext, loc: Loc): EffectDemand => combineDemands(required.map((effect) => demandEffect(context, effect, loc)));

// One inferred effect per capability, placed at its first use and carrying its last use's reference.
const inferredEffects = (demand: EffectDemand): readonly CapabilityReference[] => [...new Map(demand.unhandled.map((effect) => [effect.capability, effect])).values()];

export type { EffectDemand };
export { combineDemands, demandCapability, inferredEffects, noDemand, requireEffects };

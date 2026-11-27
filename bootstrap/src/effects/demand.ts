import type { CapabilityReference, EffectReference, Loc } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

// A capability a term uses, with its identity.
interface Demanded {
  readonly key: string;
  readonly effect: CapabilityReference;
}

// What a term needs from the effect set around it, reported up to the function or thunk that owns that set.
interface EffectDemand {
  // Capabilities outside the set, so its effect row must supply them, in use order; they join the owner's signature before the row.
  readonly viaRow: readonly Demanded[];
  // Capabilities used outside every handler, in use order; a thunk without an expected type infers its effects from them.
  readonly unhandled: readonly Demanded[];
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
  const demanded = { key: capabilityKey(context.aliases, effect), effect };
  const owedToRow = !context.effects.has(demanded.key);
  if (owedToRow && context.effectRows.size === 0) {fail(unavailable.loc, unavailable.message);}
  return { viaRow: owedToRow ? [demanded] : [], unhandled: context.handledEffects.has(demanded.key) ? [] : [demanded] };
};

const demandEffect = (context: CheckContext, effect: EffectReference, loc: Loc): EffectDemand => {
  if (effect.kind === "row") {
    if (!context.effectRows.has(effect.row)) {fail(loc, `effect row '..${effect.row}' required by call is not available`);}
    return noDemand;
  }
  if (effect.name !== undefined) {return noDemand;}
  return demandCapability(context, effect, { loc, message: `capability '${describeCapability(effect)}' required by call is not available` });
};

const requireEffects = (required: readonly EffectReference[], context: CheckContext, loc: Loc): EffectDemand => combineDemands(required.map((effect) => demandEffect(context, effect, loc)));

// One inferred effect per capability, placed at its first use and carrying its last use's reference.
const inferredEffects = (demand: EffectDemand): readonly CapabilityReference[] => [...new Map(demand.unhandled.map(({ key, effect }) => [key, effect])).values()];

export type { EffectDemand };
export { combineDemands, demandCapability, inferredEffects, noDemand, requireEffects };

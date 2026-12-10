import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { CapabilityInstance, CapabilityReference, EffectReference, Loc, Type } from "#src/syntax.ts";
import type { CheckContext } from "#src/typing/context.ts";
import { capabilityKey } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { instanceFills } from "#src/types/equivalence.ts";
import { substitute } from "#src/types/substitute.ts";

// A capability a term uses, with its identity.
interface Demanded {
  readonly key: string;
  readonly effect: CapabilityReference;
}

// What a term needs from the effect set around it, reported up to the function or thunk that owns that set.
interface EffectDemand {
  // Capabilities used outside every handler, in use order; a thunk without an expected type infers its effects from them.
  readonly unhandled: readonly Demanded[];
}

// The diagnostic raised when a capability is outside the effect set.
interface Unavailable {
  readonly loc: Loc;
  readonly message: string;
}

// The implicit cap a heap cell is built from; its unnamed requirement binds the capability variable of the same name (ltir.typ 셀 할당).
const allocatorName = "Alloc";

// The capture a cell built under these effects holds: the unnamed Alloc, when they require it.
const allocators = (effects: readonly EffectReference[]): readonly string[] => effects.some((effect) => effect.name === undefined && effect.capability === allocatorName) ? [allocatorName] : [];

const noDemand: EffectDemand = { unhandled: [] };

const combineDemands = (demands: readonly EffectDemand[]): EffectDemand => ({
  unhandled: demands.flatMap((demand) => demand.unhandled),
});

const demandCapability = (context: CheckContext, effect: CapabilityReference, unavailable: Unavailable): EffectDemand => {
  const demanded = { key: capabilityKey(context.aliases, effect), effect };
  const available = context.effects.get(demanded.key);
  if (available === undefined || !instanceFills(context.aliases, available, effect)) {fail(unavailable.loc, unavailable.message);}
  return { unhandled: [demanded] };
};

const demandEffect = (context: CheckContext, effect: EffectReference, loc: Loc): EffectDemand => {
  if (effect.name !== undefined) {return noDemand;}
  return demandCapability(context, effect, { loc, message: `capability '${describeCapability(effect)}' required by call is not available` });
};

const requireEffects = (required: readonly EffectReference[], context: CheckContext, loc: Loc): EffectDemand => combineDemands(required.map((effect) => demandEffect(context, effect, loc)));

// One inferred effect per capability, placed at its first use and carrying its last use's reference.
const inferredEffects = (demand: EffectDemand): readonly CapabilityReference[] => [...new Map(demand.unhandled.map(({ key, effect }) => [key, effect])).values()];

// The effect a consumer demands, as the callee or operation names it, paired with the evidence the consumer's scope resolves its written instance to.
interface Evidence {
  readonly key: string;
  readonly evidence: string;
}

const keyedPrefix = "k:";

// The key an evidence id is handed under when it is not a with's installed instance.
const handedKey = (id: string): string | undefined => id.startsWith(keyedPrefix) ? id.slice(keyedPrefix.length) : undefined;

const handedId = (key: string): string => `${keyedPrefix}${key}`;

const atArguments = <Instance extends CapabilityInstance>(instance: Instance, substitutions: Readonly<ReadonlyMap<string, Type>>): Instance => substitutions.size === 0 || instance.args === undefined ? instance : { ...instance, args: instance.args.map((argument) => substitute(argument, substitutions)) };

// The innermost handler instance in scope whose written form is `key` (a with shadows its enclosing scope); otherwise the evidence the enclosing function or thunk was called with.
const resolve = (context: CheckContext, key: string): string => context.evidence.get(key) ?? handedId(key);

const isUnnamedCapability = (effect: EffectReference): effect is CapabilityReference => effect.name === undefined;

// The identities a function, thunk or handler clause takes its effect evidence under, from its completed effect set.
const evidenceKeys = (aliases: Aliases, effects: readonly EffectReference[]): readonly string[] => [...new Set(effects.filter((effect) => isUnnamedCapability(effect)).map((effect) => capabilityKey(aliases, effect)))];

// A demanded effect and the same effect as written in the demanding scope.
interface Demand {
  readonly named: CapabilityReference;
  readonly written: CapabilityReference;
}

const demandEvidence = (scope: CheckContext, demands: readonly Demand[]): readonly Evidence[] => demands.map(({ named, written }) => ({ key: capabilityKey(scope.aliases, named), evidence: resolve(scope, capabilityKey(scope.aliases, written)) }));

// One static resolution: each effect is demanded under the name its owner gives it, resolved by its written form in the demanding scope.
const effectEvidence = (scope: CheckContext, effects: readonly EffectReference[], substitutions: Readonly<ReadonlyMap<string, Type>> = new Map()): readonly Evidence[] => demandEvidence(scope, effects.filter((effect) => isUnnamedCapability(effect)).map((effect) => ({ named: effect, written: atArguments(effect, substitutions) })));

interface Operation {
  readonly instance: CapabilityInstance;
  readonly tag: string;
}

// An operation's effects as its cap declares them, paired with the same effects at the instance's type arguments.
const operationDemands = (capabilities: Capabilities, { instance, tag }: Operation): readonly Demand[] => {
  const capability = capabilities.get(instance.capability);
  const type = capability?.entries.find((entry) => entry.tag === tag)?.type;
  if (capability === undefined || type?.kind !== "function") {return [];}
  const substitutions = new Map(capability.parameters.flatMap(({ name }, index): [string, Type][] => { const argument = instance.args?.[index]; return argument === undefined ? [] : [[name, argument]]; }));
  return type.effects.filter((effect) => isUnnamedCapability(effect)).map((effect) => ({ named: effect, written: atArguments(effect, substitutions) }));
};

export type { Demand, EffectDemand, Evidence };
export { allocatorName, allocators, atArguments, combineDemands, demandCapability, demandEvidence, effectEvidence, evidenceKeys, handedId, handedKey, inferredEffects, isUnnamedCapability, noDemand, operationDemands, requireEffects, resolve };

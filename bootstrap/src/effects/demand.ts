import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { CapabilityInstance, CapabilityReference, Capture, EffectReference, Loc, Type } from "#src/syntax.ts";
import { implicitVariable, nameId, namedInstance, variableId, writtenId } from "#src/effects/variables.ts";
import type { CheckContext } from "#src/typing/context.ts";
import type { EvidenceSource } from "#src/effects/evidence.ts";
import { capabilityId } from "#src/types/normalize.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { instanceFills } from "#src/types/equivalence.ts";
import { substitute } from "#src/types/substitute.ts";

// A capability a term uses, with its identity (capabilityId).
interface Demanded {
  readonly id: number;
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

// The variable `Alloc` a cell built from it captures.
const allocatorCapture = (loc: Loc): Capture => ({ kind: "variable", name: allocatorName, loc });

// The capture a cell built under these effects holds: the unnamed Alloc, when they require it.
const allocators = (effects: readonly EffectReference[]): readonly Capture[] => effects.flatMap((effect) => effect.name === undefined && effect.capability === allocatorName ? [allocatorCapture(effect.loc)] : []).slice(0, 1);

const noDemand: EffectDemand = { unhandled: [] };

const combineDemands = (demands: readonly EffectDemand[]): EffectDemand => ({
  unhandled: demands.flatMap((demand) => demand.unhandled),
});

const demandCapability = (context: CheckContext, effect: CapabilityReference, unavailable: Unavailable): EffectDemand => {
  const demanded = { id: capabilityId(context.aliases, effect), effect };
  const available = implicitVariable(context.aliases, context.capabilities, effect);
  if (available === undefined || !instanceFills(context.aliases, available, effect)) {fail(unavailable.loc, unavailable.message);}
  return { unhandled: [demanded] };
};

const demandEffect = (context: CheckContext, effect: EffectReference, loc: Loc): EffectDemand => {
  if (effect.name !== undefined) {return noDemand;}
  return demandCapability(context, effect, { loc, message: `capability '${describeCapability(effect)}' required by call is not available` });
};

const requireEffects = (required: readonly EffectReference[], context: CheckContext, loc: Loc): EffectDemand => combineDemands(required.map((effect) => demandEffect(context, effect, loc)));

// One inferred effect per capability, placed at its first use and carrying its last use's reference.
const inferredEffects = (demand: EffectDemand): readonly CapabilityReference[] => [...new Map(demand.unhandled.map(({ id, effect }) => [id, effect])).values()];

// The effect a consumer demands, as the callee or operation names it (`field`), paired with the evidence the consumer's
// Scope resolves its written instance to.
interface Evidence {
  readonly field: CapabilityInstance;
  readonly evidence: EvidenceSource;
}

const atArguments = <Instance extends CapabilityInstance>(instance: Instance, substitutions: Readonly<ReadonlyMap<string, Type>>): Instance => substitutions.size === 0 || instance.args === undefined ? instance : { ...instance, args: instance.args.map((argument) => substitute(argument, substitutions)) };

// The evidence of the capability variable: the innermost handler instance or handed variable in scope it names (a with
// Shadows its enclosing scope); otherwise what the enclosing function or thunk received for it.
const resolve = (context: CheckContext, variable: CapabilityInstance): EvidenceSource => context.evidence.get(variableId(context.aliases, variable)) ?? { kind: "received", variable };

const isUnnamedCapability = (effect: EffectReference): effect is CapabilityReference => effect.name === undefined;

// The instances a function, thunk or handler clause takes its effect evidence for, from its completed effect set: its
// Unnamed requirements, the first of each instance.
const receivedInstances = (aliases: Aliases, effects: readonly EffectReference[]): readonly CapabilityReference[] => {
  const unnamed = effects.filter((effect) => isUnnamedCapability(effect));
  const ids = unnamed.map((effect) => capabilityId(aliases, effect));
  return unnamed.filter((_effect, index) => ids.indexOf(ids[index] ?? -1) === index);
};

// A demanded effect and the same effect as written in the demanding scope.
interface Demand {
  readonly named: CapabilityReference;
  readonly written: CapabilityReference;
}

const demandEvidence = (scope: CheckContext, demands: readonly Demand[]): readonly Evidence[] => demands.map(({ named, written }) => ({ field: named, evidence: resolve(scope, written) }));

// One static resolution: each effect is demanded under the name its owner gives it, resolved by its written form in the demanding scope.
const effectEvidence = (scope: CheckContext, effects: readonly EffectReference[], substitutions: Readonly<ReadonlyMap<string, Type>> = new Map()): readonly Evidence[] => demandEvidence(scope, effects.filter((effect) => isUnnamedCapability(effect)).map((effect) => ({ named: effect, written: atArguments(effect, substitutions) })));

// The evidence for each requirement of a handler, filled from the name it carries: a clause's `{l: Log}` from the
// Variable `l` in scope at the destructuring, an unnamed `{Log}` from the variable `Log` an enclosing requirement binds.
const requiredEvidence = (effects: readonly EffectReference[], visible: CheckContext, loc: Loc): readonly EvidenceSource[] => effects.flatMap((effect) => {
  if (effect.name === undefined) {return effectEvidence(visible, [effect]).map(({ evidence }) => evidence);}
  const variable = visible.capabilities.get(nameId(effect.name));
  if (variable === undefined) {fail(loc, `capability '${effect.name}' required by the handler is not available`);}
  if (!instanceFills(visible.aliases, variable, effect)) {fail(loc, `capability '${effect.name}' is ${describeCapability(variable)}, the handler requires ${describeCapability(effect)}`);}
  return [resolve(visible, namedInstance(effect.name, loc))];
});

// What building a cell needs from the effect set, and the evidence of the Alloc it builds the cell from.
interface Allocation {
  readonly demand: EffectDemand;
  readonly allocator: EvidenceSource;
}

// Building a heap cell requires the unnamed Alloc as a perform of it does: from the effect set, or through the variable `Alloc` a thunk captures.
const demandAllocator = (context: CheckContext, loc: Loc): Allocation => {
  const effect = { kind: "capability", capability: allocatorName, loc } as const;
  const variable = context.capabilities.get(nameId(allocatorName));
  if (variable !== undefined && variableId(context.aliases, variable) !== nameId(allocatorName)) {fail(loc, `building a heap cell requires capability '${allocatorName}', but the variable '${allocatorName}' is ${describeCapability(variable)}`);}
  const demand = variable !== undefined && variable.implicit !== true ? noDemand : demandCapability(context, effect, { loc, message: `building a heap cell requires capability '${allocatorName}', which is not available` });
  return { demand, allocator: resolve(context, namedInstance(allocatorName, loc)) };
};

// Whether the variable is the one the name Alloc binds, which a cell is built from (ltir.typ: `{Alloc}` is `{Alloc: Alloc}`).
const isAllocator = (variable: CapabilityInstance): boolean => writtenId(variable) === nameId(allocatorName);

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

export type { Allocation, Demand, EffectDemand, Evidence };
export { allocatorCapture, allocatorName, allocators, atArguments, combineDemands, demandAllocator, demandCapability, isAllocator, demandEvidence, effectEvidence, inferredEffects, isUnnamedCapability, noDemand, operationDemands, receivedInstances, requireEffects, requiredEvidence, resolve };

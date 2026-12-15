import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { Comput, EffectReference, FunctionDeclaration, Type, WithEntry } from "#src/syntax.ts";
import type { Instance, NodeScene, Part, Term } from "#src/optimize/language.ts";
import { childPart, writtenForm } from "#src/optimize/language.ts";
import { freshSlot } from "#src/egraph/egraph.ts";

type Namespace = "value" | "capability" | "join";

// A declaration's parameters and effects are free in its body graph under these slots.
const rootSlot = (namespace: Namespace, name: string): string => `${namespace}:${name}`;

// Capability variables are slots by name; an unnamed effect `{Log}` is the variable its written form names, so it is
// In the same namespace under that form (ltir.typ, `{Log}` is `{Log: Log}`). Each capability slot knows its instance.
interface Scope {
  readonly value: Readonly<ReadonlyMap<string, Slot>>;
  readonly capability: Readonly<ReadonlyMap<string, Slot>>;
  readonly join: Readonly<ReadonlyMap<string, Slot>>;
  readonly instance: Readonly<ReadonlyMap<Slot, Instance>>;
  // The effect set: the variable a call or operation's unnamed effect resolves to when nothing is written for it, by
  // Written form (effects/demand.ts, demandCapability and resolve). A function's are its own unnamed effects; a thunk's
  // Body has none; a with's unnamed binding stands for its form where the set holds it.
  readonly implicit: Readonly<ReadonlyMap<string, Slot>>;
}

const emptyScope: Scope = { value: new Map(), capability: new Map(), join: new Map(), instance: new Map(), implicit: new Map() };

// The effects an operation takes, as its cap declares them over the cap's type parameters.
interface OperationSignature {
  readonly parameters: readonly string[];
  readonly effects: readonly EffectReference[];
}

type MapType = (type: Readonly<Type>) => Type;

interface Encoding {
  // Applied to every type the term writes: an inlined function's type arguments.
  readonly mapType?: MapType;
  // A global function, whose effects a call of it hands.
  readonly signature?: (name: string) => Readonly<FunctionDeclaration> | undefined;
  // An operation's own effects, which a perform of it hands.
  readonly operation?: (capability: string, tag: string) => OperationSignature | undefined;
  // Told of each term whose capabilities the encoder cannot make slots.
  readonly opaque?: () => void;
}

// The key a capability goes by in scope: its name, or the written form of an unnamed one.
const effectKey = (effect: Readonly<EffectReference>): string => effect.name ?? writtenForm(effect.capability, effect.args);

const instanceOf = (effect: Readonly<EffectReference>): Instance => effect.args === undefined ? { capability: effect.capability } : { capability: effect.capability, args: effect.args };

// The variables the effects bind, each a slot: every one by its key with its instance, the unnamed ones also in the
// Effect set, which they replace.
const effectsScope = (scope: Scope, effects: readonly (readonly [Readonly<EffectReference>, Slot])[]): Scope => ({
  ...scope,
  capability: new Map([...scope.capability, ...effects.map(([effect, slot]) => [effectKey(effect), slot] as const)]),
  instance: new Map([...scope.instance, ...effects.map(([effect, slot]) => [slot, instanceOf(effect)] as const)]),
  implicit: new Map(effects.flatMap(([effect, slot]) => effect.name === undefined ? [[writtenForm(effect.capability, effect.args), slot] as const] : [])),
});

const bindNames = (scope: Scope, namespace: Namespace, names: readonly string[]): { readonly scope: Scope; readonly slots: readonly Slot[] } => {
  const slots = names.map(() => freshSlot());
  const map = new Map(scope[namespace]);
  for (const [index, name] of names.entries()) { map.set(name, slots.at(index) ?? freshSlot()); }
  return { scope: { ...scope, [namespace]: map }, slots };
};

// Binds capability variables, each with the instance it stands for.
const bindCapabilities = (scope: Scope, bound: readonly (readonly [string, Instance])[]): { readonly scope: Scope; readonly slots: readonly Slot[] } => {
  const named = bindNames(scope, "capability", bound.map(([name]) => name));
  const instance = new Map(scope.instance);
  for (const [index, [, written]] of bound.entries()) { instance.set(named.slots.at(index) ?? freshSlot(), written); }
  return { scope: { ...named.scope, instance }, slots: named.slots };
};

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

const retypeFunction = (source: Of<"function">, mapType: MapType): Of<"function"> => ({ ...source, effects: source.effects.map((effect) => effect.args === undefined ? effect : { ...effect, args: effect.args.map(mapType) }), parameters: source.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })), result: mapType(source.result) });

const retypeHandler = (source: Of<"handler">, mapType: MapType): Of<"handler"> => ({ ...source, result: mapType(source.result), capabilities: source.capabilities.map((capability) => capability.args === undefined ? capability : { ...capability, args: capability.args.map(mapType) }) });

const retypeWith = (source: Of<"with">, mapType: MapType): Comput => ({ ...source, entries: source.entries.map((entry): WithEntry => entry.kind === "handlerEntry" ? { ...entry, bindings: entry.bindings.map((binding) => binding.args === undefined ? binding : { ...binding, args: binding.args.map(mapType) }) } : { ...entry, parameters: entry.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })) }) });

// What a case of the encoding tables can do in the scope it encodes.
interface Step {
  readonly scope: Scope;
  readonly encoding: Encoding;
  readonly add: (source: Term, parts: readonly Part[], scene?: NodeScene) => AppliedId;
  readonly term: (term: Term, scope: Scope) => AppliedId;
  // Whether building the class as a thunk or handler captures something, so builds a cell.
  readonly captures: (applied: AppliedId) => boolean;
  // A clause or handler with the encoding's type arguments substituted, for one encoded without going through term.
  readonly retypeFunction: (term: Of<"function">) => Of<"function">;
  readonly retypeHandler: (term: Of<"handler">) => Of<"handler">;
}

const children = (step: Step, terms: readonly Term[], scope: Scope = step.scope): readonly Part[] => terms.map((term) => childPart(step.term(term, scope)));

// A term the encoder could not make every capability of a slot, told to the encoding.
const opaque = (step: Step, hidden: boolean): NodeScene => {
  if (!hidden) { return {}; }
  step.encoding.opaque?.();
  return { opaque: true };
};

export type { Encoding, MapType, Namespace, Of, OperationSignature, Scope, Step };
export { bindCapabilities, bindNames, children, effectKey, effectsScope, emptyScope, instanceOf, opaque, retypeFunction, retypeHandler, retypeWith, rootSlot };

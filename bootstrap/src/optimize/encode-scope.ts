import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { CapabilityArgument, CapabilityInstance, Comput, EffectReference, FunctionDeclaration, Type, WithEntry } from "#src/syntax.ts";
import type { Instance, NodeScene, Part, Term } from "#src/optimize/language.ts";
import { childPart } from "#src/optimize/language.ts";
import { freshSlot } from "#src/egraph/egraph.ts";
import { noAliases } from "#src/types/normalize.ts";
import { requirementId } from "#src/effects/variables.ts";

// The namespaces whose binders are names; capability variables are by number.
type Namespace = "value" | "join";

// Capability variables are slots by their number (effects/variables.ts): an identifier's by its name, and an unnamed effect
// `{Log}` binds the variable its instance names (ltir.typ, `{Log}` is `{Log: Log}`). Each capability slot knows its
// Instance.
interface Scope {
  readonly value: Readonly<ReadonlyMap<string, Slot>>;
  readonly capability: Readonly<ReadonlyMap<number, Slot>>;
  readonly join: Readonly<ReadonlyMap<string, Slot>>;
  readonly instance: Readonly<ReadonlyMap<Slot, Instance>>;
  // The variables a slot of a call or operation left out takes (effects/variables.ts, implicitVariable): the innermost
  // Function's own unnamed effects; a thunk's body has none.
  readonly implicit: Readonly<ReadonlySet<Slot>>;
}

const emptyScope: Scope = { value: new Map(), capability: new Map(), join: new Map(), instance: new Map(), implicit: new Set() };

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

const instanceOf = (effect: Readonly<EffectReference>): Instance => effect.args === undefined ? { capability: effect.capability } : { capability: effect.capability, args: effect.args };

// The variables the effects bind, each a slot: every one by its number with its instance, the unnamed ones also the
// Variables left-out slots take, which they replace.
const effectsScope = (scope: Scope, effects: readonly (readonly [Readonly<EffectReference>, Slot])[]): Scope => ({
  ...scope,
  capability: new Map([...scope.capability, ...effects.map(([effect, slot]) => [requirementId(noAliases, effect), slot] as const)]),
  instance: new Map([...scope.instance, ...effects.map(([effect, slot]) => [slot, instanceOf(effect)] as const)]),
  implicit: new Set(effects.flatMap(([effect, slot]) => effect.name === undefined ? [slot] : [])),
});

const bindNames = (scope: Scope, namespace: Namespace, names: readonly string[]): { readonly scope: Scope; readonly slots: readonly Slot[] } => {
  const slots = names.map(() => freshSlot());
  const map = new Map(scope[namespace]);
  for (const [index, name] of names.entries()) { map.set(name, slots.at(index) ?? freshSlot()); }
  return { scope: { ...scope, [namespace]: map }, slots };
};

// Binds capability variables by their numbers, each with the instance it stands for.
const bindCapabilities = (scope: Scope, bound: readonly (readonly [number, Instance])[]): { readonly scope: Scope; readonly slots: readonly Slot[] } => {
  const slots = bound.map(() => freshSlot());
  const capability = new Map(scope.capability);
  const instance = new Map(scope.instance);
  for (const [index, [id, written]] of bound.entries()) {
    const slot = slots.at(index) ?? freshSlot();
    capability.set(id, slot);
    instance.set(slot, written);
  }
  return { scope: { ...scope, capability, instance }, slots };
};

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

const retypeInstance = (instance: CapabilityInstance, mapType: MapType): CapabilityInstance => instance.args === undefined ? instance : { ...instance, args: instance.args.map(mapType) };
const retypeArguments = (written: readonly CapabilityArgument[], mapType: MapType): readonly CapabilityArgument[] => written.map((argument) => ({ ...argument, target: retypeInstance(argument.target, mapType), variable: retypeInstance(argument.variable, mapType) }));

const retypeFunction = (source: Of<"function">, mapType: MapType): Of<"function"> => ({ ...source, effects: source.effects.map((effect) => effect.args === undefined ? effect : { ...effect, args: effect.args.map(mapType) }), parameters: source.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })), result: mapType(source.result) });

const retypeHandler = (source: Of<"handler">, mapType: MapType): Of<"handler"> => ({ ...source, result: mapType(source.result), capabilities: source.capabilities.map((capability) => capability.args === undefined ? capability : { ...capability, args: capability.args.map(mapType) }) });

const retypeWith = (source: Of<"with">, mapType: MapType): Comput => ({ ...source, entries: source.entries.map((entry): WithEntry => entry.kind === "handlerEntry" ? { ...entry, bindings: entry.bindings.map((binding) => binding.args === undefined ? binding : { ...binding, args: binding.args.map(mapType) }) } : { ...entry, parameters: entry.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })) }) });

// What a case of the encoding tables can do in the scope it encodes.
interface Step {
  readonly scope: Scope;
  readonly encoding: Encoding;
  // Adds the node with its types labeled in the scope (optimize/type-labels.ts), their type references after the parts.
  readonly add: (source: Term, parts: readonly Part[], scene?: NodeScene) => AppliedId;
  // Adds the node as it is, its types already labeled and its parts holding their type references.
  readonly addLabeled: (source: Term, parts: readonly Part[], scene?: NodeScene) => AppliedId;
  // The step in another scope, for a term encoded there without going through term.
  readonly within: (scope: Scope) => Step;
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
export { bindCapabilities, bindNames, children, effectsScope, emptyScope, instanceOf, opaque, retypeArguments, retypeFunction, retypeHandler, retypeWith };

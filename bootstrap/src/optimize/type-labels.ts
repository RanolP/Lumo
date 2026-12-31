import type { CapabilityInstance, Capture, Cases, Loc, Type, VariableCapture } from "#src/syntax.ts";
import type { MapType, Scope } from "#src/optimize/encode-scope.ts";
import type { OptNode, Term } from "#src/optimize/language.ts";
import { capturedInstance, dispatch, variableCapture } from "#src/syntax.ts";
import { nodeTypeReferences, optNode, typePart } from "#src/optimize/language.ts";
import { retypeArguments, retypeFunction, retypeHandler, retypeWith } from "#src/optimize/encode-scope.ts";
import type { Slot } from "#src/egraph/egraph.ts";
import { noAliases } from "#src/types/normalize.ts";
import { replaceCaptures } from "#src/types/equivalence.ts";
import { writtenId } from "#src/effects/variables.ts";

// The types a node writes, each mapped: an ascription's, a call's type arguments, the instances its and a perform's
// Capability arguments name, a function's parameter, result and
// Effect arguments, a perform's cap arguments, a handler's result and cap arguments, a with's binding arguments and join
// Parameters. Its children are other nodes.
const same = <Source extends Term>(source: Source) => (): Source => source;
const retyping: Cases<Term, (mapType: MapType) => Term> = {
  name: same, tag: same, tuple: same, thunk: same, roll: same, unroll: same,
  force: same, return: same, bundleAccess: same, bundle: same, let: same, match: same, jump: same, abort: same, dup: same, drop: same,
  assertValue: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  assertComput: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  call: (source) => (mapType) => ({ ...source, typeArguments: source.typeArguments.map(mapType), capabilityArguments: retypeArguments(source.capabilityArguments, mapType) }),
  function: (source) => (mapType) => retypeFunction(source, mapType),
  perform: (source) => (mapType) => ({ ...source, ...source.args === undefined ? {} : { args: source.args.map(mapType) }, ...source.capabilityArguments === undefined ? {} : { capabilityArguments: retypeArguments(source.capabilityArguments, mapType) } }),
  handler: (source) => (mapType) => retypeHandler(source, mapType),
  with: (source) => (mapType) => retypeWith(source, mapType),
};

const retyped = (term: Term, mapType: MapType): Term => dispatch<Term, Term["kind"], (mapType: MapType) => Term>(term, retyping)(mapType);

// A value or capability variable a node's written types name is a slot of the node, so a rewrite that renames or moves
// The node renames what its types name with it (ltir.typ, 최적화). The node's source writes such a capture by position,
// So equal types share a key: `#i` is the node's i-th type reference, a type part outside its binders, and `^k` its own
// K-th binder. Neither spelling is an LMIR name, so neither meets one.
const referenceLabel = (index: number): string => `#${index}`;
const binderLabel = (index: number): string => `^${index}`;
const labelCapture = (name: string, loc: Loc): Capture => ({ kind: "variable", name, loc });

// The slot a capture names, if any.
type Resolve = (capture: Readonly<VariableCapture>) => Slot | undefined;

// What the scope binds: a value by its name, a capability variable by its number. Values and capability variables never
// Share a name (ltir.typ, capture 집합).
const scopeResolve = (scope: Scope): Resolve => (capture) => (capture.args === undefined ? scope.value.get(capture.name) : undefined) ?? scope.capability.get(writtenId(capturedInstance(capture)));

// What labels name, by their spelling.
const namesResolve = (names: Readonly<ReadonlyMap<string, Slot>>): Resolve => (capture) => capture.args === undefined ? names.get(capture.name) : undefined;

// The slots a node's labels name: its type references and its binders, in order.
const labelSlots = (references: readonly Slot[], binders: readonly Slot[] = []): ReadonlyMap<string, Slot> => new Map([
  ...references.map((slot, index) => [referenceLabel(index), slot] as const),
  ...binders.map((slot, index) => [binderLabel(index), slot] as const),
]);

// Labels the types of one node: a capture of one of its own binders by the binder's position, any other by the type
// Reference it adds, each slot once.
class Labeler {
  public readonly references: Slot[] = [];
  readonly #binders: readonly Slot[];

  public constructor(binders: readonly Slot[] = []) {
    this.#binders = binders;
  }

  public type(type: Type, resolve: Resolve): Type {
    return replaceCaptures(noAliases, type, (capture) => capture.kind === "variable" ? [this.#label(capture, resolve)] : undefined);
  }

  #label(capture: Readonly<VariableCapture>, resolve: Resolve): Capture {
    const slot = resolve(capture);
    if (slot === undefined) { throw new Error(`internal error: an LMIR type names '${capture.name}', which nothing in scope binds`); }
    const binder = this.#binders.indexOf(slot);
    return labelCapture(binder === -1 ? referenceLabel(this.#reference(slot)) : binderLabel(binder), capture.loc);
  }

  // The slot's position among the type references, added at the end the first time.
  #reference(slot: Slot): number {
    const known = this.references.indexOf(slot);
    if (known !== -1) { return known; }
    this.references.push(slot);
    return this.references.length - 1;
  }
}

// A type labeled for a node that binds nothing, with the type references the node holds.
interface Labeled {
  readonly type: Type;
  readonly references: readonly Slot[];
}

const labeledType = (type: Type, resolve: Resolve): Labeled => {
  const labeler = new Labeler();
  return { type: labeler.type(type, resolve), references: labeler.references };
};

// The node with the type reference to the slot replaced by references to the slots, as what the slot stood for, and its
// Labels renumbered. A node's type references are the last of its parts.
const retargeted = (node: Readonly<OptNode>, slot: Slot, replacement: readonly Slot[]): OptNode => {
  const old = nodeTypeReferences(node);
  const references = [...new Set(old.flatMap((reference) => reference === slot ? replacement : [reference]))];
  const labels = new Map(old.map((reference, index) => [referenceLabel(index), (reference === slot ? replacement : [reference]).map((target) => references.indexOf(target))] as const));
  const source = retyped(node.source, (type) => replaceCaptures(noAliases, type, (capture) => {
    const targets = capture.kind === "variable" && capture.args === undefined ? labels.get(capture.name) : undefined;
    return targets?.map((index) => labelCapture(referenceLabel(index), capture.loc));
  }));
  return optNode(source, [...node.parts.filter((part) => part.kind !== "type"), ...references.map((reference) => typePart(reference))], node);
};

// The source with its binder labels following its binders to their places among the binders it keeps, or undefined
// When a type names a binder that goes.
const rebound = (source: Term, binders: readonly Slot[], kept: readonly Slot[]): Term | undefined => {
  const places = new Map(binders.map((slot, index) => [binderLabel(index), kept.indexOf(slot)] as const));
  const placeOf = (capture: Readonly<Capture>): number | undefined => capture.kind === "variable" && capture.args === undefined ? places.get(capture.name) : undefined;
  const named: Capture[] = [];
  const moved = retyped(source, (type) => replaceCaptures(noAliases, type, (capture) => {
    named.push(capture);
    const place = placeOf(capture);
    return place === undefined ? undefined : [labelCapture(binderLabel(place), capture.loc)];
  }));
  return named.some((capture) => placeOf(capture) === -1) ? undefined : moved;
};

// The term's types with every label written as the variable it decodes to.
const unlabeled = (term: Term, variables: { readonly references: readonly CapabilityInstance[]; readonly binders: readonly CapabilityInstance[] }): Term => {
  const names = new Map([
    ...variables.references.map((variable, index) => [referenceLabel(index), variable] as const),
    ...variables.binders.map((variable, index) => [binderLabel(index), variable] as const),
  ]);
  if (names.size === 0) { return term; }
  return retyped(term, (type) => replaceCaptures(noAliases, type, (capture) => {
    const variable = capture.kind === "variable" && capture.args === undefined ? names.get(capture.name) : undefined;
    return variable === undefined ? undefined : [variableCapture({ ...variable, loc: capture.loc })];
  }));
};

export type { Labeled, Resolve };
export { Labeler, labelSlots, labeledType, namesResolve, rebound, retargeted, retyped, scopeResolve, unlabeled };

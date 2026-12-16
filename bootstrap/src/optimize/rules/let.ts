import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import { add, firstOf, freeSlots, letParts, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { bindAround, childPart, nodeChildren, nodeReferences, nodeTypeReferences, replaceChildren, slotPart } from "#src/optimize/language.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { retargeted } from "#src/optimize/type-labels.ts";

// A value substitution may copy: a name, a tag, a bare tag rolled, and tuples, ascriptions and unrolls of those. None allocates.
const atomic = (graph: Graph, applied: AppliedId, seen: Readonly<ReadonlySet<number>> = new Set()): boolean => {
  const { id } = graph.findApplied(applied);
  if (seen.has(id)) { return false; }
  const inner = new Set([...seen, id]);
  return nodesOf(graph, applied).some((node) => {
    const { kind } = node.source;
    if (kind === "name" || kind === "tag") { return true; }
    if (kind === "tuple" || kind === "assertValue" || kind === "unroll") { return nodeChildren(node).every((child) => atomic(graph, child, inner)); }
    return kind === "roll" && nodeChildren(node).every((child) => nodesOf(graph, child).some((rolled) => rolled.source.kind === "tag"));
  });
};

// What a copyable value holds, as the slots a type that named it names instead: a name its slot, a tuple what its items
// Hold, a tag or bare roll nothing. Undefined for an ascription, which holds what its type writes.
const heldSlots = (graph: Graph, applied: AppliedId, seen: Readonly<ReadonlySet<number>> = new Set()): readonly Slot[] | undefined => {
  const { id } = graph.findApplied(applied);
  if (seen.has(id)) { return undefined; }
  const inner = new Set([...seen, id]);
  return firstOf(nodesOf(graph, applied), (node): readonly Slot[] | undefined => {
    const { kind } = node.source;
    if (kind === "name") { return nodeReferences(node); }
    if (kind === "tag" || kind === "roll") { return []; }
    if (kind !== "tuple" && kind !== "unroll") { return undefined; }
    const items = nodeChildren(node).map((child) => heldSlots(graph, child, inner));
    return items.every((item) => item !== undefined) ? items.flat() : undefined;
  });
};

// The class with every reference to a value slot replaced by another class, rebuilt from one representative per class.
// A written type that named the slot names what the value holds instead.
class Substitution {
  readonly #graph: Graph;
  readonly #slot: Slot;
  readonly #replacement: AppliedId;
  // A node that names the slot itself (a local callee) can take only another variable in its place.
  readonly #variable: Slot | undefined;
  readonly #held: readonly Slot[] | undefined;
  readonly #memo = new Map<string, AppliedId | undefined>();
  readonly #active = new Set<number>();
  readonly #slotNames = new Map<Slot, number>();

  public constructor(graph: Graph, slot: Slot, replacement: AppliedId) {
    this.#graph = graph;
    this.#slot = slot;
    this.#replacement = replacement;
    const renamed = nodesOf(graph, replacement).find((node) => node.source.kind === "name" && node.slotted.at(0) === true);
    this.#variable = renamed === undefined ? undefined : nodeReferences(renamed).at(0);
    this.#held = heldSlots(graph, replacement);
  }

  #key(applied: AppliedId): string {
    const names = [...applied.slots.values()].map((value) => {
      const known = this.#slotNames.get(value) ?? this.#slotNames.size;
      this.#slotNames.set(value, known);
      return known;
    });
    return `${applied.id}:${names.join(",")}`;
  }

  #rebuild(node: Readonly<OptNode>): AppliedId | undefined {
    if (node.source.kind === "name" && nodeReferences(node).at(0) === this.#slot) { return this.#replacement; }
    const children = nodeChildren(node).map((child) => this.walk(child));
    if (children.some((child) => child === undefined)) { return undefined; }
    const replaced = this.#own(replaceChildren(node, children.filter((child) => child !== undefined)));
    return replaced === undefined ? undefined : this.#graph.add(replaced);
  }

  // The node's own references to the slot replaced: one its term uses by the replacing variable, one its types name by
  // What the value holds. Undefined when the term uses it and the value is no variable, or the types cannot say.
  #own(node: Readonly<OptNode>): OptNode | undefined {
    const variable = this.#variable;
    const held = this.#held;
    const direct = nodeReferences(node).includes(this.#slot);
    const typed = nodeTypeReferences(node).includes(this.#slot);
    if ((direct && variable === undefined) || (typed && held === undefined)) { return undefined; }
    const retyped = typed && held !== undefined ? retargeted(node, this.#slot, held) : node;
    return direct && variable !== undefined ? { ...retyped, parts: retyped.parts.map((part) => part.kind === "slot" && part.slot === this.#slot ? slotPart(variable) : part) } : retyped;
  }

  public walk(applied: AppliedId): AppliedId | undefined {
    const found = this.#graph.findApplied(applied);
    if (!found.slots.values().has(this.#slot)) { return found; }
    const key = this.#key(found);
    if (this.#memo.has(key) || this.#active.has(found.id)) { return this.#memo.get(key); }
    this.#active.add(found.id);
    return this.#settle(found.id, key, firstOf(nodesOf(this.#graph, found), (node) => this.#rebuild(node)));
  }

  #settle(id: number, key: string, result: AppliedId | undefined): AppliedId | undefined {
    this.#active.delete(id);
    this.#memo.set(key, result);
    return result;
  }
}

// The value a `return` in the class returns.
const returnedValues = (graph: Graph, applied: AppliedId): readonly AppliedId[] => nodesOf(graph, applied).flatMap((node) => node.source.kind === "return" ? nodeChildren(node) : []);

// Let x = return v in b ⇒ b[x := v] when v may be copied; a body that ignores x drops a v that builds no cell.
const betaLet = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const parts = letParts(node);
  if (parts === undefined) { return undefined; }
  const values = returnedValues(graph, parts.value);
  const copyable = values.find((value) => atomic(graph, value));
  if (copyable !== undefined) { return new Substitution(graph, parts.slot, copyable).walk(parts.body); }
  const unused = !freeSlots(graph, parts.body).has(parts.slot);
  const builds = values.every((value) => nodesOf(graph, value).every((built) => built.source.kind !== "thunk" || buildsCell(graph, value)));
  return unused && values.length > 0 && !builds ? parts.body : undefined;
};

// Let x = (let y = a in b) in c ⇒ let y = a in let x = b in c.
const letMerge = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const outer = letParts(node);
  if (outer === undefined) { return undefined; }
  for (const inner of nodesOf(graph, outer.value)) {
    const nested = letParts(inner);
    if (nested !== undefined) {
      const moved = add(graph, node.source, { parts: [childPart(nested.body), ...bindAround([outer.slot], [childPart(outer.body)])], hints: node.hints });
      return add(graph, inner.source, { parts: [childPart(nested.value), ...bindAround([nested.slot], [childPart(moved)])], hints: inner.hints });
    }
  }
  return undefined;
};

// Let x = m in return x ⇒ m.
const letEta = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const parts = letParts(node);
  if (parts === undefined) { return undefined; }
  const returnsBound = returnedValues(graph, parts.body).some((value) => nodesOf(graph, value).some((named) => named.source.kind === "name" && nodeReferences(named).at(0) === parts.slot));
  return returnsBound ? parts.value : undefined;
};

const sameSlots = (left: readonly Slot[], right: readonly Slot[]): boolean => left.length === right.length && left.every((slot, index) => slot === right.at(index));

// (v : T) : T ⇒ v : T, and the same for a computation: an ascription repeated adds nothing.
const repeatedAscription = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  if (node.source.kind !== "assertValue" && node.source.kind !== "assertComput") { return undefined; }
  const inner = nodeChildren(node).at(0);
  const same = (candidate: Readonly<OptNode>): boolean => candidate.key === node.key && sameSlots(nodeTypeReferences(candidate), nodeTypeReferences(node));
  return inner !== undefined && nodesOf(graph, inner).some((candidate) => same(candidate)) ? inner : undefined;
};

// (let x = a in b) : T ⇒ let x = a in (b : T): the ascription moves into the body, so the lets can merge.
const ascribedLet = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  if (sourceOf(node, "assertComput") === undefined) { return undefined; }
  const inner = nodeChildren(node).at(0);
  for (const candidate of inner === undefined ? [] : nodesOf(graph, inner)) {
    const parts = letParts(candidate);
    if (parts !== undefined) {
      const ascribed = graph.add(replaceChildren(node, [parts.body]));
      return add(graph, candidate.source, { parts: [childPart(parts.value), ...bindAround([parts.slot], [childPart(ascribed)])], hints: candidate.hints });
    }
  }
  return undefined;
};

export { ascribedLet, betaLet, letEta, letMerge, repeatedAscription };

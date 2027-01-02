import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import { add, firstOf, freeSlots, letParts, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { bindAround, childPart, nodeChildren, nodeReferences, nodeTypeReferences, replaceChildren } from "#src/optimize/language.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";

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

// The value a `return` in the class returns.
const returnedValues = (graph: Graph, applied: AppliedId): readonly AppliedId[] => nodesOf(graph, applied).flatMap((node) => node.source.kind === "return" ? nodeChildren(node) : []);

// What a slot a let binds stands for where its value may be copied (ltir.typ, beta 축약): the value, the variable it is,
// For a node that names the slot itself (a local callee), and the slots it holds, for a type that names the slot.
interface Bound { readonly value: AppliedId; readonly variable: Slot | undefined; readonly held: readonly Slot[] | undefined }

// What a let's value binds its slot to when it returns a value that may be copied.
const copyable = (graph: Graph, value: AppliedId): Bound | undefined => {
  const copied = returnedValues(graph, value).find((returned) => atomic(graph, returned));
  if (copied === undefined) { return undefined; }
  const renamed = nodesOf(graph, copied).find((node) => node.source.kind === "name" && node.slotted.at(0) === true);
  return { value: copied, variable: renamed === undefined ? undefined : nodeReferences(renamed).at(0), held: heldSlots(graph, copied) };
};

// Let x = return v in b ⇒ b when b ignores x and v builds no cell; a v that may be copied the normalizer substitutes
// (optimize/normalize.ts).
const betaLet = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const parts = letParts(node);
  if (parts === undefined) { return undefined; }
  const values = returnedValues(graph, parts.value);
  const unused = !freeSlots(graph, parts.body).has(parts.slot);
  const builds = values.every((value) => nodesOf(graph, value).every((built) => built.source.kind !== "thunk" || buildsCell(graph, value)));
  return unused && values.length > 0 && !builds ? parts.body : undefined;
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

export { ascribedLet, betaLet, copyable, letEta, repeatedAscription };
export type { Bound };

import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import type { NodeScene, OptNode, Part, Term } from "#src/optimize/language.ts";
import { bindAround, childPart, nowhere, optNode, typePart } from "#src/optimize/language.ts";
import type { Encoding } from "#src/optimize/encode.ts";
import type { Labeled } from "#src/optimize/type-labels.ts";
import type { RewriteGraph } from "#src/egraph/rewrite.ts";
import { hole } from "#src/optimize/decode.ts";

type Graph = RewriteGraph<OptNode>;
// A rule: what it gives the node, or undefined when it does not apply.
type Rule = (graph: Graph, node: Readonly<OptNode>) => AppliedId | undefined;
type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

// What the rules know about the program outside the declaration being optimized.
interface Program {
  // A global function R2 may inline, already judged small and outside any recursive cycle.
  readonly inlinable: (name: string) => FunctionDeclaration | undefined;
  // Whether the function is #[inline(always)], so every direct call of it must be inlined.
  readonly always: (name: string) => boolean;
  // Whether the encoder makes every capability the global function's body uses a slot, so inlining renames them all.
  readonly explicit: (name: string) => boolean;
  // Whether the global function's body builds a heap cell, from the variable the name Alloc is where it runs.
  readonly buildsCells: (name: string) => boolean;
  // The program's signatures, for encoding a body.
  readonly encoding: Encoding;
  // Whether a value of the type can be local to a scope, so a perform's argument may carry a locality the type does not write.
  readonly holdsLocality: (type: Type) => boolean;
  // The type a parameter's argument is let-bound at when the call is inlined: none for a parameter that writes no
  // Captures and can hold some, which takes its argument at whatever locality it has (ltir.typ, 매개변수).
  readonly argumentType: (type: Type) => Type | undefined;
}

// The first result the function gives for the items, in order.
const firstOf = <Item, Result>(items: Readonly<Iterable<Item>>, find: (item: Item) => Result | undefined): Result | undefined => {
  for (const item of items) {
    const found = find(item);
    if (found !== undefined) { return found; }
  }
  return undefined;
};

const nodesOf = (graph: Graph, applied: AppliedId): readonly OptNode[] => [...graph.nodesApplied(applied)];

const freeSlots = (graph: Graph, applied: AppliedId): ReadonlySet<Slot> => graph.findApplied(applied).slots.values();

const isKind = <Kind extends Term["kind"]>(source: Term, kind: Kind): source is Of<Kind> => source.kind === kind;

const sourceOf = <Kind extends Term["kind"]>(node: Readonly<OptNode>, kind: Kind): Of<Kind> | undefined => isKind(node.source, kind) ? node.source : undefined;

// The body part of a node whose parts end in binders around one child: that child and the binders' slots.
const boundChild = (part: Part | undefined): { readonly slots: readonly Slot[]; readonly child: AppliedId } | undefined => {
  if (part === undefined) { return undefined; }
  if (part.kind === "child") { return { slots: [], child: part.child }; }
  if (part.kind !== "bind" || part.body.length !== 1) { return undefined; }
  const inner = boundChild(part.body.at(0));
  return inner === undefined ? undefined : { slots: [part.slot, ...inner.slots], child: inner.child };
};

const add = (graph: Graph, source: Term, { parts, ...scene }: NodeScene & { readonly parts: readonly Part[] }): AppliedId => graph.add(optNode(source, parts, scene));

// A binding's type is labeled for the ascription that types its value.
interface Binding { readonly slot: Slot; readonly hint: string; readonly value: AppliedId; readonly type?: Labeled }

// Let-binds each slot to a value class around a body.
const letChain = (graph: Graph, bindings: readonly Binding[], body: AppliedId): AppliedId => {
  let inner = body;
  for (const { slot, hint, value, type } of bindings.toReversed()) {
    const typed = type === undefined ? value : add(graph, { kind: "assertValue", value: { kind: "tag", value: "", loc: nowhere }, type: type.type, loc: nowhere }, { parts: [childPart(value), ...type.references.map((reference) => typePart(reference))] });
    const returned = add(graph, hole(nowhere), { parts: [childPart(typed)] });
    inner = add(graph, { kind: "let", name: hint, value: hole(nowhere), body: hole(nowhere), loc: nowhere }, { parts: [childPart(returned), ...bindAround([slot], [childPart(inner)])], hints: [hint] });
  }
  return inner;
};

// The value, the bound slot and the body of a let node.
const letParts = (node: Readonly<OptNode>): { readonly value: AppliedId; readonly slot: Slot; readonly body: AppliedId } | undefined => {
  if (node.source.kind !== "let") { return undefined; }
  const valuePart = node.parts.at(0);
  const body = boundChild(node.parts.at(1));
  const slot = body?.slots.at(0);
  if (valuePart?.kind !== "child" || body === undefined || slot === undefined) { return undefined; }
  return { value: valuePart.child, slot, body: body.child };
};

export type { Graph, Of, Program, Rule };
export { add, boundChild, firstOf, freeSlots, letChain, letParts, nodesOf, sourceOf };

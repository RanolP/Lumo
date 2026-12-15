import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { FunctionDeclaration, Type } from "#src/syntax.ts";
import type { OptNode, Part, Term } from "#src/optimize/language.ts";
import { bindAround, childPart, nowhere, optNode } from "#src/optimize/language.ts";
import type { RewriteGraph } from "#src/egraph/rewrite.ts";
import { hole } from "#src/optimize/decode.ts";

type Graph = RewriteGraph<OptNode>;
type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

// What the rules know about the program outside the declaration being optimized.
interface Program {
  // A global function R2 may inline, already judged small and outside any recursive cycle.
  readonly inlinable: (name: string) => FunctionDeclaration | undefined;
  // Whether the function is #[inline(always)], so every direct call of it must be inlined.
  readonly always: (name: string) => boolean;
  // The written forms of the effects a global function may abort through; undefined when it may abort another way too.
  readonly abortingEffects: (name: string) => readonly string[] | undefined;
  // Whether R2 may inline the function where its caller hands it capabilities: its body resolves no capability by
  // Written form other than what it performs, so renaming the performed ones covers every use.
  readonly handable: (name: string) => boolean;
  // The capabilities a global function takes from its caller's scope by written form, without type arguments; undefined when unknown.
  readonly calleeEffects: (name: string) => readonly string[] | undefined;
  // The capabilities an operation's own effects name, without type arguments.
  readonly operationEffects: (capability: string, tag: string) => readonly string[];
  // Whether a value of the type can be local to a scope, so a perform's argument may carry a locality the type does not write.
  readonly holdsLocality: (type: Readonly<Type>) => boolean;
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
  if (part.kind === "slot" || part.body.length !== 1) { return undefined; }
  const inner = boundChild(part.body.at(0));
  return inner === undefined ? undefined : { slots: [part.slot, ...inner.slots], child: inner.child };
};

const add = (graph: Graph, source: Term, scene: { readonly parts: readonly Part[]; readonly hints?: readonly string[] }): AppliedId => graph.add(optNode(source, scene.parts, { hints: scene.hints ?? [] }));

interface Binding { readonly slot: Slot; readonly hint: string; readonly value: AppliedId; readonly type?: Type }

// Let-binds each slot to a value class around a body.
const letChain = (graph: Graph, bindings: readonly Binding[], body: AppliedId): AppliedId => {
  let inner = body;
  for (const { slot, hint, value, type } of bindings.toReversed()) {
    const typed = type === undefined ? value : add(graph, { kind: "assertValue", value: { kind: "tag", value: "", loc: nowhere }, type, loc: nowhere }, { parts: [childPart(value)] });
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

export type { Graph, Of, Program };
export { add, boundChild, firstOf, freeSlots, letChain, letParts, nodesOf, sourceOf };

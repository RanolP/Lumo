import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { CapUse, OptNode, Part } from "#src/optimize/language.ts";
import type { Graph, Of, Program } from "#src/optimize/rules/graph.ts";
import { add, boundChild, firstOf, freeSlots, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { bindAround, capUseOf, childPart, nodeBinders, nodeChildren, nodeReferences, nodeTypeReferences, nowhere, replaceChildren, slotPart, typePart } from "#src/optimize/language.ts";
import { mayAbort, plainFunction } from "#src/optimize/rules/call.ts";
import { allocatorName } from "#src/effects/demand.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { hole } from "#src/optimize/decode.ts";
import { rebound } from "#src/optimize/type-labels.ts";
import { writtenId } from "#src/effects/variables.ts";

// The with node split into its binders, its entries' parts and its body.
interface WithShape {
  readonly source: Of<"with">;
  readonly outer: readonly Slot[];
  readonly entries: readonly Part[];
  readonly body: AppliedId;
  // The slots each entry binds, in entry order.
  readonly slots: readonly (readonly Slot[])[];
}

// The slots the binders at the front of the parts open, as many as asked, and the parts inside them.
const openBinders = (parts: readonly Part[], count: number): { readonly slots: readonly Slot[]; readonly inner: readonly Part[] } | undefined => {
  if (count === 0) { return { slots: [], inner: parts }; }
  const part = parts.at(0);
  if (part?.kind !== "bind") { return undefined; }
  const rest = openBinders(part.body, count - 1);
  return rest === undefined ? undefined : { slots: [part.slot, ...rest.slots], inner: rest.inner };
};

// The slots cut into consecutive groups of the widths.
const groupSlots = (slots: readonly Slot[], widths: readonly number[]): readonly (readonly Slot[])[] => {
  const groups: Slot[][] = [];
  let next = 0;
  for (const width of widths) {
    groups.push(slots.slice(next, next + width));
    next += width;
  }
  return groups;
};

const withShape = (node: Readonly<OptNode>): WithShape | undefined => {
  const source = sourceOf(node, "with");
  if (source === undefined) { return undefined; }
  const widths = source.entries.map((entry) => entry.kind === "handlerEntry" ? entry.bindings.length : 1);
  const opened = openBinders(node.parts, source.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => binding.name) : [entry.name]).length);
  const body = opened?.inner.at(-1);
  if (opened === undefined || body?.kind !== "child") { return undefined; }
  const slots = groupSlots(opened.slots, widths);
  return { source, outer: opened.slots, entries: opened.inner.slice(0, -1), body: body.child, slots };
};

type Replace = (node: Readonly<OptNode>) => AppliedId | undefined;

// The node with the first child the walk replaces swapped in, for a node that runs its children in its own scope:
// Lets, matches past the scrutinee, ascriptions and withs that install no handler. A function, thunk, handler or
// Callee resolves capabilities elsewhere.
const replaceChild = (graph: Graph, node: Readonly<OptNode>, walk: (child: AppliedId) => AppliedId | undefined): AppliedId | undefined => {
  const { source } = node;
  const through = source.kind === "let" || source.kind === "match" || source.kind === "assertComput" || (source.kind === "with" && source.entries.every((entry) => entry.kind === "joinEntry"));
  const children = through ? nodeChildren(node) : [];
  return firstOf(children.keys(), (index) => {
    const child = children.at(index);
    const inner = child === undefined || (source.kind === "match" && index === 0) ? undefined : walk(child);
    return inner === undefined ? undefined : graph.add(replaceChildren(node, children.map((other, position) => position === index ? inner : other)));
  });
};

// The first perform the predicate replaces that runs in the scope of the class.
class PerformSearch {
  readonly #graph: Graph;
  readonly #replace: Replace;
  readonly #seen = new Set<number>();

  public constructor(graph: Graph, replace: Replace) {
    this.#graph = graph;
    this.#replace = replace;
  }

  public first(applied: AppliedId): AppliedId | undefined {
    const { id } = this.#graph.findApplied(applied);
    if (this.#seen.has(id)) { return undefined; }
    this.#seen.add(id);
    return firstOf(nodesOf(this.#graph, applied), (node) => this.#replace(node) ?? replaceChild(this.#graph, node, (child) => this.first(child)));
  }
}

// A clause a perform may call directly: it takes no type arguments, cannot abort to the with, and has no parameter
// That can be local: a perform accepts an argument of any locality, a call only what the parameter writes.
const directClause = (graph: Graph, node: Readonly<OptNode>, program: Program): boolean => {
  const source = plainFunction(node);
  const body = boundChild(node.parts.at(node.slotted.filter(Boolean).length));
  return source !== undefined && body !== undefined && !mayAbort(graph, body.child) && source.parameters.every((parameter) => !program.holdsLocality(parameter.type));
};

// One handler written in place in a with entry, with the slots the entry binds.
interface Installed {
  readonly entry: Readonly<Extract<Of<"with">["entries"][number], { readonly kind: "handlerEntry" }>>;
  readonly slots: readonly Slot[];
  readonly handler: Readonly<OptNode>;
  readonly program: Program;
}

// The clause of the handler for the capability's operation.
const clauseOf = (handler: Readonly<OptNode>, capability: string | undefined, tag: string): AppliedId | undefined => {
  const tags = sourceOf(handler, "handler")?.capabilities.flatMap((written) => written.entries.map((clause) => [written.capability, clause.tag] as const)) ?? [];
  const index = tags.findIndex(([candidate, operation]) => candidate === capability && operation === tag);
  return index === -1 ? undefined : nodeChildren(handler).at(index);
};

// The slot a clause's effect at the index takes at the perform: one it fills from the with's scope keeps that variable,
// One its operation declares is what the perform hands under that written form. Undefined for a named effect the
// Clause does not fill, which the perform cannot hand.
const clauseSlot = (clause: Readonly<OptNode>, perform: Readonly<OptNode>, index: number): Slot | undefined => {
  const effect = sourceOf(clause, "function")?.effects.at(index);
  if (effect === undefined) { return undefined; }
  if (clause.slotted.at(index) === true) { return nodeReferences(clause).at(clause.slotted.slice(0, index).filter(Boolean).length); }
  const key = writtenId(effect);
  const own = (perform.caps ?? []).findIndex((cap) => cap.name === undefined && writtenId(cap.instance) === key);
  return effect.name === undefined && own !== -1 ? nodeReferences(perform).slice(1).at(own) : undefined;
};

// What the clause's effects are at the perform, or undefined when one has no slot there.
const clauseCaps = (clause: Readonly<OptNode>, perform: Readonly<OptNode>): { readonly caps: readonly CapUse[]; readonly slots: readonly Slot[] } | undefined => {
  const effects = sourceOf(clause, "function")?.effects ?? [];
  const slots = effects.flatMap((_effect, index) => clauseSlot(clause, perform, index) ?? []);
  if (sourceOf(clause, "function") === undefined || slots.length !== effects.length) { return undefined; }
  return { caps: effects.map((effect) => capUseOf(effect, false)), slots };
};

// The clause call a perform of the installed handler becomes, or undefined when the perform reaches another handler.
const clauseCall = (graph: Graph, { entry, slots, handler, program }: Installed, perform: Readonly<OptNode>): AppliedId | undefined => {
  const performed = sourceOf(perform, "perform");
  if (performed === undefined || perform.caps === undefined) { return undefined; }
  const binding = entry.bindings.find((_candidate, index) => nodeReferences(perform).at(0) === slots.at(index));
  const clause = clauseOf(handler, binding?.capability, performed.tag);
  return clause === undefined ? undefined : firstOf(nodesOf(graph, clause), (node) => {
    const handed = directClause(graph, node, program) ? clauseCaps(node, perform) : undefined;
    return handed === undefined ? undefined : add(graph, { kind: "call", callee: hole(nowhere), typeArguments: [], capabilityArguments: [], arguments: [], loc: nowhere }, { parts: [...handed.slots.map((slot) => slotPart(slot)), childPart(clause), ...nodeChildren(perform).map((child) => childPart(child))], caps: handed.caps });
  });
};

// The with's body with its first perform of the handler the entry at the index installs turned into a clause call.
const directBody = (graph: Graph, shape: WithShape, { index, program }: { readonly index: number; readonly program: Program }): AppliedId | undefined => {
  const entry = shape.source.entries.at(index);
  const part = shape.entries.at(index);
  // A perform of the handler names a variable the entry binds, so a body that names none performs none of it.
  const performed = [...freeSlots(graph, shape.body)].some((slot) => shape.slots.at(index)?.includes(slot) === true);
  if (entry?.kind !== "handlerEntry" || part?.kind !== "child" || !performed) { return undefined; }
  return firstOf(nodesOf(graph, part.child), (handler) => {
    const found = { entry, slots: shape.slots.at(index) ?? [], handler, program };
    return new PerformSearch(graph, (perform) => clauseCall(graph, found, perform)).first(shape.body);
  });
};

// R1: a perform of a handler written in place in a with ⇒ a call of the clause.
const directPerform = (graph: Graph, node: Readonly<OptNode>, program: Program): AppliedId | undefined => {
  const shape = withShape(node);
  const body = shape === undefined ? undefined : firstOf(shape.source.entries.keys(), (index) => directBody(graph, shape, { index, program }));
  return body === undefined ? undefined : graph.add(replaceChildren(node, [...nodeChildren(node).slice(0, -1), body]));
};

// Whether the class is a handler written in place that builds no cell, so building it runs and allocates nothing.
const staticHandler = (graph: Graph, applied: AppliedId): boolean => nodesOf(graph, applied).some((built) => built.source.kind === "handler") && !buildsCell(graph, applied);

// Whether some term under the class resolves a capability by written form the encoder could not follow.
const hidesCapabilities = (graph: Graph, applied: AppliedId): boolean => {
  const seen = new Set<number>();
  const visit = (current: AppliedId): boolean => {
    const { id } = graph.findApplied(current);
    if (seen.has(id)) { return false; }
    seen.add(id);
    return nodesOf(graph, current).some((node) => node.opaque === true || nodeChildren(node).some((child) => visit(child)));
  };
  return visit(applied);
};

// The with's source without its entry at the index, its types naming the binders it keeps where they now are; undefined
// When one of its types names a variable the entry binds.
const withoutEntrySource = (node: Readonly<OptNode>, shape: WithShape, index: number): Of<"with"> | undefined => {
  const own = new Set(shape.slots.at(index));
  const binders = nodeBinders(node);
  const source = rebound({ ...shape.source, entries: shape.source.entries.filter((_entry, position) => position !== index) }, binders, binders.filter((slot) => !own.has(slot)));
  return source?.kind === "with" ? source : undefined;
};

// Whether the with's entry at the index can go: a handler written in place, so building it runs nothing, that builds no
// Cell an Alloc would observe and installs no Alloc, and whose variables nothing in the with uses, so nothing performs
// It or aborts to it.
const removableEntry = (graph: Graph, node: Readonly<OptNode>, scene: { readonly shape: WithShape; readonly index: number }): boolean => {
  const { shape, index } = scene;
  const entry = shape.source.entries.at(index);
  const part = shape.entries.at(index);
  const own = new Set(shape.slots.at(index));
  // The checks that read no more than the with's classes come before the walks of the handler and the body.
  const named = nodeChildren(node).some((child) => [...freeSlots(graph, child)].some((slot) => own.has(slot)));
  if (entry?.kind !== "handlerEntry" || part?.kind !== "child" || named || entry.bindings.some((binding) => binding.capability === allocatorName)) { return false; }
  return withoutEntrySource(node, shape, index) !== undefined && staticHandler(graph, part.child) && !hidesCapabilities(graph, shape.body);
};

// The with without its entry at the index, or its body when no entry is left.
const withoutEntry = (graph: Graph, node: Readonly<OptNode>, scene: { readonly shape: WithShape; readonly index: number }): AppliedId => {
  const { shape, index } = scene;
  const own = new Set(shape.slots.at(index));
  const source = withoutEntrySource(node, shape, index);
  if (source === undefined) { throw new Error("internal error: a with entry a type names was removed"); }
  if (source.entries.length === 0) { return shape.body; }
  const inner = [...shape.entries.filter((_part, position) => position !== index), childPart(shape.body)];
  const hints = node.hints.filter((_hint, position) => !own.has(shape.outer.at(position) ?? ""));
  return add(graph, source, { parts: [...bindAround(shape.outer.filter((slot) => !own.has(slot)), inner), ...nodeTypeReferences(node).map((slot) => typePart(slot))], hints });
};

// Rule 10: a handler entry nothing in the with can reach is removed, and a with left empty is its body.
const unusedHandler = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const shape = withShape(node);
  if (shape === undefined) { return undefined; }
  const index = shape.source.entries.findIndex((_entry, position) => removableEntry(graph, node, { shape, index: position }));
  return index === -1 ? undefined : withoutEntry(graph, node, { shape, index });
};

export { directPerform, unusedHandler };

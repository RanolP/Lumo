import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { Graph, Of, Program } from "#src/optimize/rules/graph.ts";
import type { OptNode, Part } from "#src/optimize/language.ts";
import { add, boundChild, firstOf, freeSlots, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { bindAround, childPart, nodeChildren, nodeReferences, nowhere, replaceChildren, writtenForm } from "#src/optimize/language.ts";
import { mayAbort, plainFunction } from "#src/optimize/rules/call.ts";
import { AmbientUse } from "#src/optimize/rules/ambient.ts";
import { allocatorName } from "#src/effects/demand.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { hole } from "#src/optimize/decode.ts";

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

const installedForms = (source: Of<"with">): ReadonlySet<string> => new Set(source.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => writtenForm(binding.capability, binding.args)) : []));

// A clause a perform may call directly: it takes no type arguments, names no effect, cannot abort to the with, takes
// No effect the with itself installs, so the perform's scope hands it what the with's scope would, and has no parameter
// That can be local: a perform accepts an argument of any locality, a call only what the parameter writes.
const directClause = (graph: Graph, clause: AppliedId, scene: { readonly installed: Readonly<ReadonlySet<string>>; readonly program: Program }): boolean => nodesOf(graph, clause).some((node) => {
  const source = plainFunction(node);
  const body = boundChild(node.parts.at(0));
  return source !== undefined && body !== undefined && !mayAbort(graph, body.child)
    && source.effects.every((effect) => !scene.installed.has(writtenForm(effect.capability, effect.args)))
    && source.parameters.every((parameter) => !scene.program.holdsLocality(parameter.type));
});

// One handler written in place in a with entry, with the slots the entry binds.
interface Installed {
  readonly entry: Readonly<Extract<Of<"with">["entries"][number], { readonly kind: "handlerEntry" }>>;
  readonly slots: readonly Slot[];
  readonly handler: Readonly<OptNode>;
  readonly installed: Readonly<ReadonlySet<string>>;
  readonly program: Program;
}

// The clause of the handler for the capability's operation.
const clauseOf = (handler: Readonly<OptNode>, capability: string | undefined, tag: string): AppliedId | undefined => {
  const tags = sourceOf(handler, "handler")?.capabilities.flatMap((written) => written.entries.map((clause) => [written.capability, clause.tag] as const)) ?? [];
  const index = tags.findIndex(([candidate, operation]) => candidate === capability && operation === tag);
  return index === -1 ? undefined : nodeChildren(handler).at(index);
};

// The clause call a perform of the installed handler becomes, or undefined when the perform reaches another handler.
const clauseCall = (graph: Graph, { entry, slots, handler, installed, program }: Installed, perform: Readonly<OptNode>): AppliedId | undefined => {
  const performed = sourceOf(perform, "perform");
  if (performed === undefined || (performed.capabilityArguments?.length ?? 0) > 0) { return undefined; }
  const binding = entry.bindings.find((candidate, index) => perform.slotted.at(0) === true ? nodeReferences(perform).at(0) === slots.at(index) : writtenForm(candidate.capability, candidate.args) === writtenForm(performed.capability, performed.args));
  const clause = clauseOf(handler, binding?.capability, performed.tag);
  if (clause === undefined || !directClause(graph, clause, { installed, program })) { return undefined; }
  return add(graph, { kind: "call", callee: hole(nowhere), typeArguments: [], capabilityArguments: [], arguments: [], loc: nowhere }, { parts: [childPart(clause), ...nodeChildren(perform).map((child) => childPart(child))] });
};

// The with's body with its first perform of the handler the entry at the index installs turned into a clause call.
const directBody = (graph: Graph, shape: WithShape, { index, program }: { readonly index: number; readonly program: Program }): AppliedId | undefined => {
  const entry = shape.source.entries.at(index);
  const part = shape.entries.at(index);
  if (entry?.kind !== "handlerEntry" || part?.kind !== "child") { return undefined; }
  const installed = installedForms(shape.source);
  return firstOf(nodesOf(graph, part.child), (handler) => {
    const found = { entry, slots: shape.slots.at(index) ?? [], handler, installed, program };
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
const staticHandler = (graph: Graph, applied: AppliedId, ambient: Readonly<ReadonlySet<string>>): boolean => nodesOf(graph, applied).some((built) => built.source.kind === "handler") && !buildsCell(graph, applied, ambient);

// Whether the with's entry at the index can go: a handler written in place, so building it runs nothing, that builds no
// Cell an Alloc would observe and installs no Alloc, and that nothing in the with names or reaches, so nothing performs it
// Or aborts to it.
const removableEntry = (graph: Graph, node: Readonly<OptNode>, scene: { readonly shape: WithShape; readonly index: number; readonly program: Program; readonly ambient: Readonly<ReadonlySet<string>> }): boolean => {
  const { shape, index, program } = scene;
  const entry = shape.source.entries.at(index);
  const part = shape.entries.at(index);
  if (entry?.kind !== "handlerEntry" || part?.kind !== "child" || !staticHandler(graph, part.child, scene.ambient)) { return false; }
  const heads = new Set(entry.bindings.map((binding) => binding.capability));
  const own = new Set(shape.slots.at(index));
  const named = nodeChildren(node).some((child) => [...freeSlots(graph, child)].some((slot) => own.has(slot)));
  return !heads.has(allocatorName) && !named && new AmbientUse(graph, program, heads).free(shape.body);
};

// The with without its entry at the index, or its body when no entry is left.
const withoutEntry = (graph: Graph, node: Readonly<OptNode>, scene: { readonly shape: WithShape; readonly index: number }): AppliedId => {
  const { shape, index } = scene;
  const own = new Set(shape.slots.at(index));
  const entries = shape.source.entries.filter((_entry, position) => position !== index);
  if (entries.length === 0) { return shape.body; }
  const inner = [...shape.entries.filter((_part, position) => position !== index), childPart(shape.body)];
  const hints = node.hints.filter((_hint, position) => !own.has(shape.outer.at(position) ?? ""));
  return add(graph, { ...shape.source, entries }, { parts: bindAround(shape.outer.filter((slot) => !own.has(slot)), inner), hints });
};

// Rule 10: a handler entry nothing in the with can reach is removed, and a with left empty is its body.
const unusedHandler = (graph: Graph, node: Readonly<OptNode>, { program, ambient }: { readonly program: Program; readonly ambient: Readonly<ReadonlySet<string>> }): AppliedId | undefined => {
  const shape = withShape(node);
  if (shape === undefined) { return undefined; }
  const index = shape.source.entries.findIndex((_entry, position) => removableEntry(graph, node, { shape, index: position, program, ambient }));
  return index === -1 ? undefined : withoutEntry(graph, node, { shape, index });
};

export { directPerform, unusedHandler };

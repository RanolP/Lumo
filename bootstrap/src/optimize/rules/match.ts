import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { Graph, Of } from "#src/optimize/rules/graph.ts";
import { boundChild, letChain, nodesOf, sourceOf } from "#src/optimize/rules/graph.ts";
import { nodeBinders, nodeChildren } from "#src/optimize/language.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { Pattern } from "#src/syntax.ts";

type Selected = readonly AppliedId[] | "unknown" | "no";

const selectTag = (nodes: readonly OptNode[], value: string): Selected => {
  const tag = nodes.find((node) => node.source.kind === "tag");
  if (tag === undefined) { return "unknown"; }
  return tag.source.kind === "tag" && tag.source.value === value ? [] : "no";
};

// The value under ascriptions, when the class holds no constructor itself.
const unascribed = (graph: Graph, value: AppliedId): AppliedId => {
  const nodes = nodesOf(graph, value);
  const ascribed = nodes.find((node) => node.source.kind === "assertValue" && !nodes.some((other) => other.source.kind === "tag" || other.source.kind === "tuple"));
  const inner = ascribed === undefined ? undefined : nodeChildren(ascribed).at(0);
  return inner === undefined ? value : unascribed(graph, inner);
};

// A tuple pattern against the classes' nodes, each item matched by the function.
const selectTuple = (items: readonly Pattern[], nodes: readonly OptNode[], selectItem: (item: Readonly<Pattern>, child: AppliedId) => Selected): Selected => {
  const tuple = nodes.find((node) => node.source.kind === "tuple" && nodeChildren(node).length === items.length);
  if (tuple === undefined) { return "unknown"; }
  const children = nodeChildren(tuple);
  const parts = items.map((item, index): Selected => {
    const child = children.at(index);
    return child === undefined ? "unknown" : selectItem(item, child);
  });
  if (parts.includes("no")) { return "no"; }
  if (parts.includes("unknown")) { return "unknown"; }
  return parts.flatMap((part) => typeof part === "string" ? [] : part);
};

// Whether a value says its own type. A tag or a tuple of them takes its type from an ascription around it, as an enum's
// Variant does from the tuple it is an item of, so a let that binds it alone would bind another type.
const typed = (graph: Graph, value: AppliedId): boolean => {
  const nodes = nodesOf(graph, value);
  return nodes.some((node) => node.source.kind === "assertValue") || !nodes.some((node) => node.source.kind === "tag" || node.source.kind === "tuple");
};

// Match on a value just built ⇒ the first case its pattern selects, its captures let-bound to the parts.
const select = (graph: Graph, pattern: Readonly<Pattern>, value: AppliedId): Selected => {
  if (pattern.kind === "capturePattern") { return typed(graph, value) ? [value] : "unknown"; }
  const nodes = nodesOf(graph, unascribed(graph, value));
  return pattern.kind === "tagPattern" ? selectTag(nodes, pattern.value) : selectTuple(pattern.items, nodes, (item, child) => select(graph, item, child));
};

// The first case whose pattern selects the value and what its captures take, or undefined when one cannot be told.
const firstCase = (graph: Graph, cases: Of<"match">["cases"], value: AppliedId): { readonly index: number; readonly selected: readonly AppliedId[] } | undefined => {
  for (const [index, matchCase] of cases.entries()) {
    const selected = select(graph, matchCase.pattern, value);
    if (selected === "unknown") { return undefined; }
    if (selected !== "no") { return { index, selected }; }
  }
  return undefined;
};

// The source name of the slot the node binds.
const binderHint = (node: Readonly<OptNode>, slot: Slot): string => {
  const binders = nodeBinders(node);
  return node.hints.find((_hint, position) => binders.at(position) === slot) ?? "x";
};

const knownCase = (graph: Graph, node: Readonly<OptNode>): AppliedId | undefined => {
  const match = sourceOf(node, "match");
  const valuePart = node.parts.at(0);
  if (match === undefined || valuePart?.kind !== "child") { return undefined; }
  const chosen = firstCase(graph, match.cases, valuePart.child);
  const body = chosen === undefined ? undefined : boundChild(node.parts.at(chosen.index + 1));
  if (chosen === undefined || body === undefined) { return undefined; }
  return letChain(graph, body.slots.map((slot, position) => ({ slot, hint: binderHint(node, slot), value: chosen.selected.at(position) ?? valuePart.child })), body.child);
};

export { knownCase };

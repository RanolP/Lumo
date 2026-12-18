import type { AppliedId, Language, NodeVisitor } from "#src/egraph/egraph.ts";
import { EGraph } from "#src/egraph/egraph.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

// Leaves with a name, and pairs.
type Node = { readonly kind: "leaf"; readonly name: string } | { readonly kind: "pair"; readonly left: AppliedId; readonly right: AppliedId };

const visit = (node: Node, visitor: NodeVisitor): Node => (node.kind === "leaf" ? node : { ...node, left: visitor.child(node.left), right: visitor.child(node.right) });
const language: Language<Node> = { kind: (node) => node.kind, dataKey: (node) => (node.kind === "leaf" ? node.name : ""), visit };
const leaf = (name: string): Node => ({ kind: "leaf", name });
const pair = (left: AppliedId, right: AppliedId): Node => ({ kind: "pair", left, right });

const changed = 0;
const parent = 1;
const grandparent = 2;

// A graph of a, b and c, with ((a, a), (a, a)) above a, its changes so far taken.
const built = (): { readonly graph: EGraph<Node>; readonly classes: Readonly<Record<"apart" | "first" | "inner" | "other" | "outer", AppliedId>> } => {
  const graph = new EGraph(language);
  const first = graph.add(leaf("a"));
  const inner = graph.add(pair(first, first));
  const classes = { first, other: graph.add(leaf("b")), apart: graph.add(leaf("c")), inner, outer: graph.add(pair(inner, inner)) };
  graph.changedSince();
  return { graph, classes };
};

await test("changedSince names the classes that changed and those above them, by distance, then starts over", () => {
  const { graph, classes: { first, other, apart, inner, outer } } = built();
  graph.union(first, other);
  const distances = graph.changedSince();
  const at = (applied: AppliedId): number | undefined => distances.get(graph.findApplied(applied).id);
  assert.deepEqual([at(first), at(inner), at(outer), at(apart)], [changed, parent, grandparent, undefined]);
  assert.equal(graph.changedSince().size, 0);
});

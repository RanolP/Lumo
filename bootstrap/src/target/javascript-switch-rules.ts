import type { AppliedId, CostFunction, Language, RecExpr } from "#src/egraph/egraph.ts";
import type { Rewrite, RewriteGraph } from "#src/egraph/rewrite.ts";
import type { SimpleTsNode, SwitchArm } from "#src/target/simple-ts-ast.ts";
import { mapSimpleTs, printSimpleTsNode } from "#src/target/simple-ts-ast.ts";
import { patternNode, patternVariable } from "#src/egraph/pattern.ts";
import type { PatternMatch } from "#src/egraph/ematch.ts";
import { SlotMap } from "#src/egraph/egraph.ts";

type Node = SimpleTsNode<AppliedId>;

const language: Language<Node> = {
  kind: (node) => node.kind,
  dataKey: (node) => {
    switch (node.kind) {
      case "raw": { return JSON.stringify([node.code, node.terminates, node.switchCode, node.cost]); }
      case "tagTest": { return JSON.stringify([node.subject, node.literal, node.code]); }
      case "if": { return ""; }
      case "switch": { return JSON.stringify([node.subject, node.cases.map(({ literal, terminates }) => [literal, terminates])]); }
      default: { return node satisfies never; }
    }
  },
  visit: (node, { child }) => mapSimpleTs(node, child),
};

const printSimpleTs = ({ node, children }: Readonly<RecExpr<Node>>, spell: (subject: string) => string): string => {
  const ordered = children.values();
  const rendered = mapSimpleTs(node, () => {
    const next = ordered.next();
    if (next.done === true) { throw new Error(`missing child of JS ${node.kind}`); }
    return printSimpleTs(next.value, spell);
  });
  return printSimpleTsNode(rendered, spell, true);
};

const printCost: CostFunction<Node> = (node, childCosts) => {
  const syntax = mapSimpleTs(node, () => "");
  const override = node.kind === "raw" ? node.cost : undefined;
  const own = override ?? Buffer.byteLength(printSimpleTsNode(syntax), "utf8");
  return childCosts.reduce((total, cost) => total + cost, own);
};

const hole = { id: 0, slots: new SlotMap() };
const searcher = patternNode<Node>(
  { kind: "if", test: hole, consequent: hole, otherwise: hole },
  patternVariable("test"),
  patternVariable("consequent"),
  patternVariable("otherwise"),
);

interface TaggedArm {
  readonly subject: string;
  readonly arm: SwitchArm<AppliedId>;
  readonly otherwise: AppliedId;
}

type Raw = Extract<Node, { readonly kind: "raw" }>;

const switchBody = (graph: RewriteGraph<Node>, id: Readonly<AppliedId>, raw: Raw): AppliedId => (
  raw.switchCode === undefined ? id : graph.add({ kind: "raw", ...raw.switchCode, terminates: raw.terminates })
);

const taggedArm = (graph: RewriteGraph<Node>, { substitution }: Readonly<PatternMatch>): TaggedArm | undefined => {
  const testId = substitution.get("test");
  const bodyId = substitution.get("consequent");
  const otherwise = substitution.get("otherwise");
  if (testId === undefined || bodyId === undefined || otherwise === undefined) { return undefined; }
  const test = [...graph.nodesApplied(testId)].find((node) => node.kind === "tagTest");
  const body = [...graph.nodesApplied(bodyId)].find((node) => node.kind === "raw");
  if (test === undefined || body === undefined) { return undefined; }
  return { subject: test.subject, arm: { literal: test.literal, body: switchBody(graph, bodyId, body), terminates: body.terminates }, otherwise };
};

const switchRules: readonly Rewrite<Node>[] = [
  {
    // A tag test and its fallback as a switch of one case.
    name: "tagSwitch",
    searcher,
    applier: (graph, match): AppliedId | undefined => {
      const tagged = taggedArm(graph, match);
      if (tagged === undefined) { return tagged; }
      const { subject, arm, otherwise } = tagged;
      const fallback = [...graph.nodesApplied(otherwise)].find((node) => node.kind === "raw");
      if (fallback === undefined) { return undefined; }
      return graph.add({ kind: "switch", subject, cases: [arm], otherwise: switchBody(graph, otherwise, fallback) });
    },
  },
  {
    // A tag test before a switch on the same subject as one more case of it.
    name: "tagIntoSwitch",
    searcher,
    applier: (graph, match): AppliedId | undefined => {
      const tagged = taggedArm(graph, match);
      if (tagged === undefined) { return tagged; }
      const { subject, arm, otherwise } = tagged;
      const tail = [...graph.nodesApplied(otherwise)].find((node) => node.kind === "switch");
      return tail?.subject === subject ? graph.add({ ...tail, cases: [arm, ...tail.cases] }) : undefined;
    },
  },
];

export { language, printCost, printSimpleTs, switchRules };

import type { Graph, Program } from "#src/optimize/rules/graph.ts";
import { ascribedLet, betaLet, letEta, letMerge, repeatedAscription } from "#src/optimize/rules/let.ts";
import { betaCall, betaForce, inlineCall } from "#src/optimize/rules/call.ts";
import { directPerform, unusedHandler } from "#src/optimize/rules/handler.ts";
import type { AppliedId } from "#src/egraph/egraph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import type { Rewrite } from "#src/egraph/rewrite.ts";
import { firstOf } from "#src/optimize/rules/graph.ts";
import { knownCase } from "#src/optimize/rules/match.ts";
import { patternVariable } from "#src/egraph/pattern.ts";

type Rule = (graph: Graph, node: Readonly<OptNode>) => AppliedId | undefined;

// Each rule looks at every node of a class and adds the first result the class does not hold yet.
const rewrite = (rule: Rule): Rewrite<OptNode> => ({
  searcher: patternVariable("root"),
  applier: (graph, { root }) => firstOf(graph.nodesApplied(root), (node) => {
    const target = rule(graph, node);
    return target === undefined || graph.equivalent(target, root) ? undefined : target;
  }),
});

// The ambient capabilities are the heads of the optimized function's unnamed effects, which its body names by written form.
const rules = (program: Program, ambient: Readonly<ReadonlySet<string>>): readonly Rewrite<OptNode>[] => [
  rewrite((graph, node) => betaLet(graph, node, ambient)),
  rewrite(letMerge),
  rewrite(letEta),
  rewrite((graph, node) => betaForce(graph, node, ambient)),
  rewrite(repeatedAscription),
  rewrite(ascribedLet),
  rewrite(betaCall),
  rewrite(knownCase),
  rewrite((graph, node) => directPerform(graph, node, program)),
  rewrite((graph, node) => unusedHandler(graph, node, { program, ambient })),
  rewrite((graph, node) => inlineCall(graph, node, program)),
];

export type { Program } from "#src/optimize/rules/graph.ts";
export { rules };

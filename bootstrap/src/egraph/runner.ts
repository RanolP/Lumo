import type { AppliedId } from "#src/egraph/language.ts";
import type { EGraph } from "#src/egraph/egraph.ts";
import type { PatternMatch } from "#src/egraph/ematch.ts";
import type { Rewrite } from "#src/egraph/rewrite.ts";
import { ematch } from "#src/egraph/ematch.ts";
import { rewriteTarget } from "#src/egraph/rewrite.ts";

type StopReason = "saturated" | "iteration-limit" | "node-limit";

interface RunnerLimits {
  readonly iterationLimit?: number;
  readonly nodeLimit?: number;
}

interface RunReport {
  readonly stopReason: StopReason;
  readonly iterations: number;
  readonly nodeCount: number;
}

const defaultIterationLimit = 30;
const defaultNodeLimit = 10_000;

// Rules that share one searcher share its matches, found once against the graph every search of an iteration sees.
const searchAll = <Node>(graph: Readonly<EGraph<Node>>, rules: readonly Rewrite<Node>[]): readonly (readonly PatternMatch[])[] => {
  const found = new Map<Rewrite<Node>["searcher"], readonly PatternMatch[]>();
  return rules.map(({ searcher }) => {
    const known = found.get(searcher);
    if (known !== undefined) { return known; }
    const matches = ematch(graph, searcher);
    found.set(searcher, matches);
    return matches;
  });
};

const runIteration = <Node>(graph: Readonly<EGraph<Node>>, rules: readonly Rewrite<Node>[]): boolean => {
  const searches = searchAll(graph, rules);
  const equalities = rules.flatMap((rule, index) => {
    const replacements: [AppliedId, AppliedId][] = [];
    for (const match of searches[index]) {
      const target = rewriteTarget(graph, rule, match);
      if (target !== undefined) { replacements.push([match.root, target]); }
    }
    return replacements;
  });
  let changed = false;
  for (const [left, right] of equalities) { changed = graph.union(left, right) || changed; }
  graph.rebuild();
  return changed;
};

// Limits are checked between complete batches. The last batch can cross the node limit.
const run = <Node>(
  graph: Readonly<EGraph<Node>>,
  rules: readonly Rewrite<Node>[],
  { iterationLimit = defaultIterationLimit, nodeLimit = defaultNodeLimit }: RunnerLimits = {},
): RunReport => {
  graph.rebuild();
  let iterations = 0;
  while (graph.nodeCount <= nodeLimit && iterations < iterationLimit) {
    const changed = runIteration(graph, rules);
    iterations += 1;
    if (graph.nodeCount <= nodeLimit && !changed) {
      return { stopReason: "saturated", iterations, nodeCount: graph.nodeCount };
    }
  }
  const stopReason = graph.nodeCount > nodeLimit ? "node-limit" : "iteration-limit";
  return { stopReason, iterations, nodeCount: graph.nodeCount };
};

export type { RunReport, RunnerLimits, StopReason };
export { run };

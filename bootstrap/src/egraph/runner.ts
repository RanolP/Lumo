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

// Rules that share one searcher share its matches, found once against the graph every search of an iteration sees, at the
// Classes only names if it names any.
const searchAll = <Node>(graph: Readonly<EGraph<Node>>, rules: readonly Rewrite<Node>[], only?: Readonly<ReadonlyMap<number, number>>): readonly (readonly PatternMatch[])[] => {
  const found = new Map<Rewrite<Node>["searcher"], readonly PatternMatch[]>();
  return rules.map(({ searcher }) => {
    const known = found.get(searcher);
    if (known !== undefined) { return known; }
    const matches = ematch(graph, searcher, only);
    found.set(searcher, matches);
    return matches;
  });
};

// Whether a rule may give something new at the match: always in the first batch, else when a change is no further below
// The match's root than the rule reads.
const near = (rule: Readonly<Pick<Rewrite<unknown>, "reads">>, match: Readonly<PatternMatch>, only: Readonly<ReadonlyMap<number, number>> | undefined): boolean => {
  const distance = only?.get(match.root.id);
  return distance === undefined || rule.reads === undefined || distance <= rule.reads;
};

const runIteration = <Node>(graph: Readonly<EGraph<Node>>, rules: readonly Rewrite<Node>[], only?: Readonly<ReadonlyMap<number, number>>): boolean => {
  const searches = searchAll(graph, rules, only);
  const equalities = rules.flatMap((rule, index) => {
    const replacements: [AppliedId, AppliedId][] = [];
    for (const match of searches[index].filter((found) => near(rule, found, only))) {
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

// Limits are checked between complete batches. The last batch can cross the node limit. After the first batch, rules
// Search only the classes that changed in the last one and the classes above them: rules read a class and what is below
// It, so elsewhere they would give what they gave before, which the graph already holds (egg's runner searches all
// Classes every time; this is egglog's semi-naive evaluation).
const run = <Node>(
  graph: Readonly<EGraph<Node>>,
  rules: readonly Rewrite<Node>[],
  { iterationLimit = defaultIterationLimit, nodeLimit = defaultNodeLimit }: RunnerLimits = {},
): RunReport => {
  // The first batch searches every class: what earlier runs did with other rules says nothing about these.
  graph.changedSince();
  let only: ReadonlyMap<number, number> | "every" = "every";
  let iterations = 0;
  while (graph.nodeCount <= nodeLimit && iterations < iterationLimit) {
    const changed = runIteration(graph, rules, only === "every" ? undefined : only);
    only = graph.changedSince();
    iterations += 1;
    if (graph.nodeCount <= nodeLimit && !changed) {
      return { stopReason: "saturated", iterations, nodeCount: graph.nodeCount };
    }
  }
  return { stopReason: graph.nodeCount > nodeLimit ? "node-limit" : "iteration-limit", iterations, nodeCount: graph.nodeCount };
};

export type { RunReport, RunnerLimits, StopReason };
export { run };

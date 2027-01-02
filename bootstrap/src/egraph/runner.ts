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

// What a rule did over a run, as egglog's run report counts it: the matches it was applied at, the targets it gave, the
// Unions that changed the graph, and the time its applier took. Targets that changed nothing are work the graph already held.
interface RuleReport {
  readonly name: string;
  readonly matches: number;
  readonly targets: number;
  readonly unions: number;
  readonly applyMs: number;
}

interface RunReport {
  readonly stopReason: StopReason;
  readonly iterations: number;
  readonly nodeCount: number;
  readonly searchMs: number;
  readonly rebuildMs: number;
  readonly rules: readonly RuleReport[];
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

// A run's counts as they add up, one entry per rule, the runner's part of it timed.
class Tally {
  readonly #rules: { readonly name: string; matches: number; targets: number; unions: number; applyMs: number }[];
  readonly #spent = { search: 0, rebuild: 0 };
  #iterations = 0;

  public constructor(rules: readonly Readonly<Pick<Rewrite<unknown>, "name">>[]) {
    this.#rules = rules.map(({ name }) => ({ name, matches: 0, targets: 0, unions: 0, applyMs: 0 }));
  }

  public timed<Result>(part: "search" | "rebuild", work: () => Result): Result {
    const started = performance.now();
    const result = work();
    this.#spent[part] += performance.now() - started;
    return result;
  }

  // The targets the rule at the index gives at its matches, counted with the time the applier took.
  public applied<Target>(index: number, matches: number, work: () => readonly Target[]): readonly Target[] {
    const started = performance.now();
    const targets = work();
    const counts = this.#rules[index];
    counts.matches += matches;
    counts.targets += targets.length;
    counts.applyMs += performance.now() - started;
    return targets;
  }

  // One batch: every rule searched and applied against the same graph, then every equality it gave unioned.
  public iterate<Node>(graph: Readonly<EGraph<Node>>, rules: readonly Rewrite<Node>[], only?: Readonly<ReadonlyMap<number, number>>): boolean {
    const searches = this.timed("search", () => searchAll(graph, rules, only));
    const equalities = rules.flatMap((rule, index) => {
      const matches = searches[index].filter((found) => near(rule, found, only));
      return this.applied(index, matches.length, () => matches.flatMap((match) => {
        const target = rewriteTarget(graph, rule, match);
        return target === undefined ? [] : [[match.root, target, index] as const];
      }));
    });
    const merged = equalities.filter(([left, right, index]) => {
      const changed = graph.union(left, right);
      if (changed) { this.#rules[index].unions += 1; }
      return changed;
    });
    this.timed("rebuild", () => { graph.rebuild(); });
    this.#iterations += 1;
    return merged.length > 0;
  }

  public get iterations(): number { return this.#iterations; }

  public report(stopReason: StopReason, nodeCount: number): RunReport {
    return { stopReason, iterations: this.#iterations, nodeCount, searchMs: this.#spent.search, rebuildMs: this.#spent.rebuild, rules: this.#rules.map((counts: RuleReport) => ({ ...counts })) };
  }
}

// Limits are checked between complete batches. The last batch can cross the node limit. After the first batch, rules
// Search only the classes that changed in the last one and the classes above them: rules read a class and what is below
// It, so elsewhere they would give what they gave before, which the graph already holds (egg's runner searches all
// Classes every time; this is egglog's semi-naive evaluation).
const run = <Node>(
  graph: Readonly<EGraph<Node>>,
  rules: readonly Rewrite<Node>[],
  { iterationLimit = defaultIterationLimit, nodeLimit = defaultNodeLimit }: RunnerLimits = {},
): RunReport => {
  const tally = new Tally(rules);
  const stop = (reason: StopReason): RunReport => tally.report(reason, graph.nodeCount);
  // The first batch searches every class: what earlier runs did with other rules says nothing about these.
  graph.changedSince();
  let only: ReadonlyMap<number, number> | "every" = "every";
  while (graph.nodeCount <= nodeLimit && tally.iterations < iterationLimit) {
    const changed = tally.iterate(graph, rules, only === "every" ? undefined : only);
    only = graph.changedSince();
    if (graph.nodeCount <= nodeLimit && !changed) { return stop("saturated"); }
  }
  return stop(graph.nodeCount > nodeLimit ? "node-limit" : "iteration-limit");
};

export type { RuleReport, RunReport, RunnerLimits, StopReason };
export { run };

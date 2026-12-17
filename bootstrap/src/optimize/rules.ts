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

// Every rule visits every class through this one searcher, so the runner finds its matches once for all of them.
const everyClass = patternVariable("root");

// The nodes of each matched class as an iteration's rules read them. Reading a class renames each of its nodes, which
// Dominated optimization time; the rules only read the nodes, so they share one reading of a match until the graph's
// Version moves.
class Readings {
  #version = -1;
  readonly #read = new Map<AppliedId, readonly OptNode[]>();

  public nodes(graph: Graph, root: AppliedId): readonly OptNode[] {
    if (graph.version !== this.#version) {
      this.#read.clear();
      this.#version = graph.version;
    }
    const known = this.#read.get(root);
    if (known !== undefined) { return known; }
    const nodes = [...graph.nodesApplied(root)];
    this.#read.set(root, nodes);
    return nodes;
  }
}

// Each rule looks at every node of a class and adds the first result the class does not hold yet.
// LetEta reads the values the body's returns return, two classes below the let.
const returnedValueDepth = 2;

// Reads says how many classes below the node the rule looks, when it is bounded (Rewrite.reads).
const rewrite = (readings: Readonly<Readings>, rule: Rule, reads?: number): Rewrite<OptNode> => ({
  searcher: everyClass,
  ...reads === undefined ? {} : { reads },
  applier: (graph, { root }) => firstOf(readings.nodes(graph, root), (node) => {
    const target = rule(graph, node);
    return target === undefined || graph.equivalent(target, root) ? undefined : target;
  }),
});

const rules = (program: Program): readonly Rewrite<OptNode>[] => {
  const readings = new Readings();
  return [
    rewrite(readings, betaLet),
    // The let's value class.
    rewrite(readings, letMerge, 1),
    rewrite(readings, letEta, returnedValueDepth),
    rewrite(readings, betaForce),
    // The ascribed class.
    rewrite(readings, repeatedAscription, 1),
    rewrite(readings, ascribedLet, 1),
    rewrite(readings, (graph, node) => betaCall(graph, node, program)),
    rewrite(readings, knownCase),
    rewrite(readings, (graph, node) => directPerform(graph, node, program)),
    rewrite(readings, unusedHandler),
    // The call alone, and the program.
    rewrite(readings, (graph, node) => inlineCall(graph, node, program), 0),
  ];
};

// R2 alone, over the #[inline(always)] functions alone: the pass that inlines every direct call of them before the others run.
const alwaysRules = (program: Program): readonly Rewrite<OptNode>[] => {
  const always: Program = { ...program, inlinable: (name) => program.always(name) ? program.inlinable(name) : undefined };
  return [rewrite(new Readings(), (graph, node) => inlineCall(graph, node, always), 0)];
};

export type { Program } from "#src/optimize/rules/graph.ts";
export { alwaysRules, rules };

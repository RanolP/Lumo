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

// A rule with its name and, when it is bounded, how many classes below the node it looks (Rewrite.reads).
interface Named { readonly name: string; readonly rule: Rule; readonly reads?: number }
const rewrite = (readings: Readonly<Readings>, { name, rule, reads }: Readonly<Named>): Rewrite<OptNode> => ({
  name,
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
    rewrite(readings, { name: "betaLet", rule: betaLet }),
    // The let's value class.
    rewrite(readings, { name: "letMerge", rule: letMerge, reads: 1 }),
    rewrite(readings, { name: "letEta", rule: letEta, reads: returnedValueDepth }),
    rewrite(readings, { name: "betaForce", rule: betaForce }),
    // The ascribed class.
    rewrite(readings, { name: "repeatedAscription", rule: repeatedAscription, reads: 1 }),
    rewrite(readings, { name: "ascribedLet", rule: ascribedLet, reads: 1 }),
    rewrite(readings, { name: "betaCall", rule: (graph, node) => betaCall(graph, node, program) }),
    rewrite(readings, { name: "knownCase", rule: knownCase }),
    rewrite(readings, { name: "directPerform", rule: (graph, node) => directPerform(graph, node, program) }),
    rewrite(readings, { name: "unusedHandler", rule: unusedHandler }),
    // The call alone, and the program.
    rewrite(readings, { name: "inlineCall", rule: (graph, node) => inlineCall(graph, node, program), reads: 0 }),
  ];
};

// R2 alone, over the #[inline(always)] functions alone: the pass that inlines every direct call of them before the others run.
const alwaysRules = (program: Program): readonly Rewrite<OptNode>[] => {
  const always: Program = { ...program, inlinable: (name) => program.always(name) ? program.inlinable(name) : undefined };
  return [rewrite(new Readings(), { name: "inlineAlways", rule: (graph, node) => inlineCall(graph, node, always), reads: 0 })];
};

export type { Program } from "#src/optimize/rules/graph.ts";
export { alwaysRules, rules };

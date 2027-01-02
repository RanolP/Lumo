import type { Graph, Program } from "#src/optimize/rules/graph.ts";
import { ascribedLet, betaLet, letEta, repeatedAscription } from "#src/optimize/rules/let.ts";
import { betaCall, betaForce, inlineCall } from "#src/optimize/rules/call.ts";
import { directPerform, unusedHandler } from "#src/optimize/rules/handler.ts";
import type { NormalRule } from "#src/optimize/normalize.ts";
import { knownCase } from "#src/optimize/rules/match.ts";

// The normalization rules of ltir.typ (최적화), each by its name, in the order the normalizer tries them at a node.
const rules = (program: Program): readonly NormalRule[] => [
  { name: "betaLet", rule: betaLet },
  { name: "letEta", rule: letEta },
  { name: "betaForce", rule: betaForce },
  { name: "repeatedAscription", rule: repeatedAscription },
  { name: "ascribedLet", rule: ascribedLet },
  { name: "betaCall", rule: (graph: Graph, node) => betaCall(graph, node, program) },
  { name: "knownCase", rule: knownCase },
  { name: "directPerform", rule: (graph: Graph, node) => directPerform(graph, node, program) },
  { name: "unusedHandler", rule: unusedHandler },
  { name: "inlineCall", rule: (graph: Graph, node) => inlineCall(graph, node, program), grows: true },
];

// R2 alone, over the #[inline(always)] functions alone: the pass that inlines every direct call of them before the others run.
const alwaysRules = (program: Program): readonly NormalRule[] => {
  const always: Program = { ...program, inlinable: (name) => program.always(name) ? program.inlinable(name) : undefined };
  return [{ name: "inlineAlways", rule: (graph: Graph, node) => inlineCall(graph, node, always) }];
};

export type { Program } from "#src/optimize/rules/graph.ts";
export { alwaysRules, rules };

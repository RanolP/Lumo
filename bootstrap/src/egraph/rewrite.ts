import type { AppliedId } from "#src/egraph/language.ts";
import type { EGraph } from "#src/egraph/egraph.ts";
import type { Pattern } from "#src/egraph/pattern.ts";
import type { PatternMatch } from "#src/egraph/ematch.ts";
import { instantiate } from "#src/egraph/pattern.ts";

type RewriteGraph<Node> = Readonly<Pick<EGraph<Node>, "add" | "equivalent" | "findApplied" | "language" | "nodesApplied" | "version">>;
// Return a replacement in the match's slot context, or undefined to skip it.
type RewriteApplier<Node> = (graph: RewriteGraph<Node>, match: PatternMatch) => AppliedId | undefined;

interface Rewrite<Node> {
  readonly searcher: Pattern<Node>;
  readonly applier: Pattern<Node> | RewriteApplier<Node>;
}

const rewriteTarget = <Node>(
  graph: RewriteGraph<Node>,
  { applier }: Rewrite<Node>,
  match: PatternMatch,
): AppliedId | undefined => {
  if (typeof applier === "function") { return applier(graph, match); }
  return instantiate(graph, applier, match.substitution);
};

export type { Rewrite, RewriteApplier, RewriteGraph };
export { rewriteTarget };

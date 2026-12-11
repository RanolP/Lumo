import type { AppliedId, Language } from "#src/egraph/language.ts";
import { childrenOf, mapChildren } from "#src/egraph/language.ts";
import type { EGraph } from "#src/egraph/egraph.ts";

interface VariablePattern {
  readonly kind: "variable";
  readonly name: string;
}

interface NodePattern<Node> {
  readonly kind: "node";
  // The template's AppliedIds are placeholders. Children follow Language.visit order.
  readonly node: Readonly<Node>;
  readonly children: readonly Pattern<Node>[];
}

type Pattern<Node> = VariablePattern | NodePattern<Node>;
type Substitution = Readonly<ReadonlyMap<string, AppliedId>>;

const patternVariable = (name: string): VariablePattern => ({ kind: "variable", name });

const patternNode = <Node>(node: Node, ...children: readonly Pattern<Node>[]): NodePattern<Node> => ({
  kind: "node",
  node,
  children,
});

const checkPatternArity = <Node>(language: Language<Node>, pattern: NodePattern<Node>): void => {
  const expected = childrenOf(language, pattern.node).length;
  if (pattern.children.length !== expected) {
    throw new Error(`Pattern for ${language.kind(pattern.node)} needs ${expected} children, got ${pattern.children.length}`);
  }
};

// The substitution and the RHS template share the pattern's slot names.
const instantiate = <Node>(
  graph: Readonly<Pick<EGraph<Node>, "add" | "language">>,
  pattern: Pattern<Node>,
  substitution: Substitution,
): AppliedId => {
  if (pattern.kind === "variable") {
    const applied = substitution.get(pattern.name);
    if (applied === undefined) { throw new Error(`Unbound pattern variable ?${pattern.name}`); }
    return applied;
  }
  const { language } = graph;
  checkPatternArity(language, pattern);
  let index = 0;
  const node = mapChildren(language, pattern.node, () => {
    const child = instantiate(graph, pattern.children[index], substitution);
    index += 1;
    return child;
  });
  return graph.add(node);
};

export type { NodePattern, Pattern, Substitution, VariablePattern };
export { checkPatternArity, instantiate, patternNode, patternVariable };

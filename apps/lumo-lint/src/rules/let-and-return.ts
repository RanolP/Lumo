// Let-and-return: a block that ends in `let x = e; x` gives e itself (tooling.typ, lumo-lint).
import type { Finding, Rule, RuleContext } from "#lint/rules/rule.ts";
import type { TreeNode } from "lumo-bootstrap/src/stage0/tree.ts";

// A let and the name after it.
const pair = 2;

const nodes = (node: Readonly<TreeNode>, field: string): readonly TreeNode[] => node.children.filter((child): child is TreeNode => child.type === "node" && child.field === field);
const tokens = (node: Readonly<TreeNode>, kind: string): readonly string[] => node.children.flatMap((child) => (child.type === "token" && child.kind === kind ? [child.text] : []));

// The one name a let binds when its pattern is a lone name and no type is written for it.
const boundName = (statement: Readonly<TreeNode>): string | undefined => {
  if (statement.kind !== "let_statement" || nodes(statement, "type_").length > 0) { return undefined; }
  const alternatives = nodes(statement, "pattern").flatMap((written) => nodes(written, "alternatives"));
  const pattern = alternatives.length === 1 ? alternatives.at(0) : undefined;
  if (pattern?.kind !== "path_pattern" || pattern.children.some((child) => child.type === "node")) { return undefined; }
  const names = tokens(pattern, "ident");
  return names.length === 1 ? names.at(0) : undefined;
};

// The name a block's last statement reads when it is a bare name without a `;`.
const resultName = (statement: Readonly<TreeNode>): string | undefined => {
  if (statement.kind !== "expr_statement" || tokens(statement, "semi").length > 0) { return undefined; }
  const expression = nodes(statement, "expr").at(0);
  return expression?.kind === "ident_expr" ? tokens(expression, "ident").at(0) : undefined;
};

const blocks = (node: Readonly<TreeNode>): readonly TreeNode[] => [
  ...node.kind === "block_expr" ? [node] : [],
  ...node.children.flatMap((child) => (child.type === "node" ? blocks(child) : [])),
];

const findingIn = (context: Readonly<RuleContext>, block: Readonly<TreeNode>): readonly Finding[] => {
  const statements = nodes(block, "statements");
  const [binding, result] = statements.slice(-pair);
  if (statements.length < pair) { return []; }
  const name = boundName(binding);
  if (name === undefined || resultName(result) !== name) { return []; }
  const keyword = context.syntax.significant.find((located) => located.token.kind === "keyword_let" && located.ancestors.includes(binding));
  return keyword === undefined ? [] : [{ range: keyword.range, message: `${name} is returned right after it is bound; return its value instead` }];
};

const letAndReturn: Rule = { name: "let-and-return", kind: "syntax", check: (context) => blocks(context.syntax.root).flatMap((block) => findingIn(context, block)) };

export { letAndReturn };

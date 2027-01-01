// Reads the conditions of the Lumo stage0 tree (lumo.typ, 조건), whose terms are expressions, which the caller reads.
import type { Clause, Condition, Contracted, Expression, ImplReference, TypeArgument } from "#src/lumo/syntax.ts";
import type { TreeNode, TreeToken } from "#src/stage0/tree.ts";
import { child, fail, need, nodes, parenthesized, text, texts, tokens, type, typeList } from "#src/stage0/lumo-type-ast.ts";

type Term = (node: TreeNode) => Expression;

const operatorOf = (node: TreeNode): TreeToken => need(tokens(node, "op").at(0));

const same = (left: TreeNode, right: TreeNode, term: Term): Condition => {
  const first = term(left);
  return { kind: "same", left: first, right: term(right), loc: first.loc };
};

// The condition `->`, `&&`, `||` or `===` makes of its operands; another operator makes a term.
const joined = (node: TreeNode, term: Term): Condition | undefined => {
  const { kind } = operatorOf(node);
  const [left, right] = [need(child(node, "lhs")), need(child(node, "rhs"))];
  if (kind === "op_same") { return same(left, right, term); }
  if (kind !== "arrow_thin" && kind !== "op_andand" && kind !== "op_oror") { return undefined; }
  // eslint-disable-next-line no-use-before-define -- conditions nest
  const [first, second] = [condition(left, term), condition(right, term)];
  if (kind === "arrow_thin") { return { kind: "implies", premise: first, conclusion: second, loc: first.loc }; }
  return { kind: kind === "op_andand" ? "both" : "either", left: first, right: second, loc: first.loc };
};

// The condition a node's form makes: an operator's, a `!`'s, or the one in its parentheses.
const formed = (node: TreeNode, term: Term): Condition | undefined => {
  if (node.kind === "expr_infix") { return joined(node, term); }
  // eslint-disable-next-line no-use-before-define -- conditions nest
  if (node.kind === "expr_prefix" && operatorOf(node).kind === "bang") { return { kind: "negated", operand: condition(need(child(node, "operand")), term), loc: node.loc }; }
  const inner = node.kind === "paren_expr" ? parenthesized(node, nodes(node, "items")) : undefined;
  // eslint-disable-next-line no-use-before-define -- conditions nest
  return inner === undefined ? undefined : condition(inner, term);
};

// A condition as written; anything that forms none is a Bool term.
const condition = (node: TreeNode, term: Term): Condition => {
  const found = formed(node, term);
  if (found !== undefined) { return found; }
  const value = term(node);
  return { kind: "holds", term: value, loc: value.loc };
};

// `ensures c` or `ensures name: c`.
const clause = (node: TreeNode, term: Term): Clause => {
  const first = need(child(node, "first"));
  const named = child(node, "named");
  if (named === undefined) { return { name: undefined, condition: condition(first, term), loc: node.loc }; }
  if (first.kind !== "ident_expr" || text(first, "name") === "return") { return fail(first.loc, "a clause's name is an identifier"); }
  return { name: text(first, "name"), condition: condition(named, term), loc: node.loc };
};

// The ensures a fn or an operation writes.
const contracts = (node: TreeNode, term: Term): Contracted => {
  const written = child(node, "contracts");
  return written === undefined ? {} : { ensures: nodes(written, "clauses").map((item) => clause(item, term)) };
};

// `T as PartialOrd` or `descending[T]()`, which a condition's call names in its `{…}`.
const implReference = (node: TreeNode): ImplReference => node.kind === "bound_impl_ref"
  ? { kind: "boundImpl", self: type(need(child(node, "self"))), capability: type(need(child(node, "cap_"))), loc: node.loc }
  : { kind: "namedImpl", path: texts(node, "path"), arguments: typeList(child(node, "type_arguments"), "arguments"), loc: node.loc };

// The fields or impl names a `{…}` holds, when the node is one.
const braced = (node: TreeNode): readonly TreeNode[] => {
  const tail = node.kind === "expr_postfix" && operatorOf(node).kind === "brace_open" ? child(node, "tail") : undefined;
  return tail === undefined ? [] : nodes(tail, "fields");
};
const namesImpls = (items: readonly TreeNode[]): boolean => items.some((item) => item.kind !== "field_value");

// A call's callee apart from what stands between it and the `(`: the impls a `{…}` names, or the type arguments of a `[…]`.
interface Applied { readonly operand: TreeNode; readonly impls?: readonly ImplReference[]; readonly typeArguments?: readonly TypeArgument[] }
const appliedImpls = (applied: TreeNode): Applied => {
  const items = braced(applied);
  if (namesImpls(items)) { return { operand: need(child(applied, "operand")), impls: items.map((item) => implReference(item)) }; }
  // The grammar reads types there when it can, so what stands in this `[…]` is no type.
  return applied.kind === "expr_postfix" && operatorOf(applied).kind === "bracket_open" ? fail(operatorOf(applied).loc, "[…] before a call's ( holds type arguments; to call an element write (v[0])(x)") : { operand: applied };
};
// `s.next[u8, _](x)`; `_` leaves its type argument to inference.
const appliedTypes = (operand: TreeNode, tail: TreeNode): Applied => {
  const typeArguments = nodes(tail, "arguments").map((item): TypeArgument => item.kind === "inferred_argument" ? { kind: "inferred", loc: item.loc } : type(item));
  return typeArguments.length === 0 ? fail(tail.loc, "empty type arguments are left out, with their brackets") : { operand, typeArguments };
};

export { appliedImpls, appliedTypes, braced, condition, contracts, namesImpls, operatorOf };

// Reads the expressions of the Lumo stage0 tree, with the fns and associated types of the impl bodies a with holds.
import type { AssociatedType, Attribute, ChosenImpl, ElementsPrefix, Expression, MethodDeclaration, Statement, StringPart } from "#src/lumo/syntax.ts";
import { appliedImpls, appliedTypes, braced, contracts, namesImpls, operatorOf } from "#src/stage0/lumo-condition-ast.ts";
import { child, fail, fieldless, has, need, nodes, numberLiteral, ownToken, parenthesized, pattern, readerAt, signature, text, texts, token, tokens, type, typeList } from "#src/stage0/lumo-type-ast.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { TreeNode } from "#src/stage0/tree.ts";
import { scanString } from "#src/lumo/lex/strings.ts";

const comparisons = new Map<string, "==" | "!=" | "<" | "<=" | ">" | ">=">([["op_eqeq", "=="], ["op_ne", "!="], ["op_lt", "<"], ["op_le", "<="], ["op_gt", ">"], ["op_ge", ">="]]);
const logical = new Map<string, "&&" | "||">([["op_andand", "&&"], ["op_oror", "||"]]);
const arithmetic = new Map<string, "+" | "-" | "*" | "/" | "%">([["op_plus", "+"], ["op_minus", "-"], ["op_star", "*"], ["op_slash", "/"], ["op_percent", "%"]]);

// What a conversion needs besides the node: the source and the UTF-16 index of each of its UTF-8 offsets.
interface Context { readonly source: string; readonly index: (at: number) => number }

interface ImplBody { readonly methods: readonly MethodDeclaration[]; readonly associated: readonly AssociatedType[] }

const isMember = (node: TreeNode): boolean => node.kind === "expr_postfix" && operatorOf(node).kind === "dot" && token(need(child(node, "tail")), "name") !== undefined;

// A string literal, read again by the old lexer's string scanner over its text, with each interpolation's expression read
// From the tree.
const stringLiteral = (context: Context, node: TreeNode): Expression => {
  const interpolations = nodes(node, "parts").flatMap((part) => part.children.filter((item): item is TreeNode => item.type === "node"));
  const start = context.index(need(token(node, "open")).at);
  const ends = interpolations.map((item) => context.index(ownToken(item, "paren_close").at) + 1 - start);
  const reader = readerAt(context.source.slice(start), node.loc);
  const scanned = scanString(reader, (inner) => {
    const end = need(ends.shift());
    while (reader.taken() < end) { inner.take(); }
    return [];
  });
  let next = 0;
  const parts = scanned.parts.map((part): StringPart => {
    if (part.kind === "literal") { return part; }
    const value = need(child(need(interpolations[next]), "value"));
    next += 1;
    // eslint-disable-next-line no-use-before-define -- expressions nest
    return { kind: "interpolation", text: part.text, expression: expression(context, value), loc: part.loc };
  });
  return { ...scanned, parts };
};

// eslint-disable-next-line no-use-before-define -- expressions nest
const expressions = (context: Context, node: TreeNode | undefined, name: string): readonly Expression[] => node === undefined ? [] : nodes(node, name).map((item) => expression(context, item));
// eslint-disable-next-line no-use-before-define -- expressions nest
const expressionAt = (context: Context, node: TreeNode, name: string): Expression => expression(context, need(child(node, name)));

const plainStatement = (context: Context, node: TreeNode): Statement => {
  if (node.kind === "expr_statement") {
    const value = expressionAt(context, node, "expr");
    return { kind: "expressionStatement", expression: value, loc: value.loc };
  }
  const written = child(node, "type_");
  return { kind: "let", pattern: pattern(need(child(node, "pattern"))), type: written === undefined ? undefined : type(written), value: expressionAt(context, node, "value"), loc: node.loc };
};

// `#[inline(always)]`: the attributes written before an item or a method.
const attributes = (node: TreeNode): readonly Attribute[] => nodes(node, "attributes").map((attribute) => ({ path: texts(attribute, "path"), arguments: texts(attribute, "arguments"), loc: attribute.loc }));

const method = (context: Context, node: TreeNode): MethodDeclaration => {
  const marks = attributes(node);
  return {
    name: text(node, "name"),
    aborts: token(node, "aborts") !== undefined,
    ...signature(need(child(node, "signature")), ownToken(node, "keyword_fn").loc),
    // eslint-disable-next-line no-use-before-define -- expressions nest
    ...contracts(node, (written) => expression(context, written)),
    body: expressionAt(context, node, "body"),
    ...marks.length === 0 ? {} : { attributes: marks },
  };
};

const associatedType = (node: TreeNode): AssociatedType => {
  const written = child(node, "type_");
  return { name: text(node, "name"), type: written === undefined ? undefined : type(written), loc: node.loc };
};

// A cap impl's or a with's body: its fns, `fn! op` where the operation may abort, and its associated types.
const implBody = (context: Context, node: TreeNode): ImplBody => {
  const members = nodes(node, "members");
  const held = members.find((item) => item.kind === "held_impl");
  if (held !== undefined) { return fail(held.loc, "only a type impl holds named impls"); }
  return { methods: members.filter((item) => item.kind === "method").map((item) => method(context, item)), associated: members.filter((item) => item.kind === "associated_type").map((item) => associatedType(item)) };
};

const chosenImpl = (context: Context, node: TreeNode): ChosenImpl => {
  const instance = type(need(child(node, "instance")));
  const choice = need(child(node, "choice"));
  if (choice.kind === "named_choice") { return { kind: "namedChoice", instance, path: texts(choice, "path"), loc: instance.loc }; }
  const abort = child(choice, "abort_");
  return { kind: "inlineChoice", instance, abort: abort === undefined ? undefined : type(abort), ...implBody(context, need(child(choice, "body"))), loc: instance.loc };
};

const statementsOf = (context: Context, statements: readonly TreeNode[], loc: Loc): Expression => {
  const done: Statement[] = [];
  for (const [index, statement] of statements.entries()) {
    const ended = statement.kind === "with_statement" || (statement.kind === "expr_statement" && !has(statement, "semi"));
    // eslint-disable-next-line no-use-before-define -- a block's end holds the statements after a with
    if (ended) { return endedBlock(context, { statements: statements.slice(index), done, loc }); }
    done.push(plainStatement(context, statement));
  }
  return { kind: "block", statements: done, result: undefined, loc };
};

const withExpression = (context: Context, node: TreeNode, rest: readonly TreeNode[]): Expression => {
  const body = statementsOf(context, rest, node.loc);
  if (rest.length === 0) { return fail(node.loc, "a with is followed by the statements it applies to"); }
  return { kind: "with", binding: chosenImpl(context, node), body, loc: node.loc };
};

// A block's end: its result, which must be its last statement, or a with that holds the statements after it.
const endedBlock = (context: Context, block: { readonly statements: readonly TreeNode[]; readonly done: readonly Statement[]; readonly loc: Loc }): Expression => {
  const [first, ...rest] = block.statements;
  const statement = need(first);
  if (statement.kind === "with_statement") { return { kind: "block", statements: block.done, result: withExpression(context, statement, rest), loc: block.loc }; }
  if (rest.length > 0) { return fail(need(rest[0]).loc, "expected ';' or '}' after an expression"); }
  return { kind: "block", statements: block.done, result: expressionAt(context, statement, "expr"), loc: block.loc };
};

const elements = (context: Context, node: TreeNode, at: { readonly prefix: ElementsPrefix | undefined; readonly loc: Loc }): Expression => {
  const first = child(node, "first");
  const rest = child(node, "rest");
  const count = rest?.kind === "count_rest" ? expressionAt(context, rest, "count") : undefined;
  const more = rest?.kind === "list_rest" ? expressions(context, rest, "items") : [];
  // eslint-disable-next-line no-use-before-define -- expressions nest
  const items = first === undefined ? [] : [expression(context, first), ...more];
  return { kind: "elements", prefix: at.prefix, elements: items, count, loc: at.loc };
};

// An element literal's prefix names a type: `Vec` or `util.Vec`.
const prefixPath = (path: Expression, loc: Loc): Expression => {
  const named = path.kind === "identifier" || (path.kind === "dottedAccess" && path.receiver.kind === "identifier");
  return named ? path : fail(loc, "an element literal's prefix is a type, such as Vec or util.Vec");
};

// `mut m.conn` passes a place to a mut parameter, `let rest` and `let mut rest` a new name to a let parameter.
const argument = (context: Context, node: TreeNode): Expression => {
  if (node.kind === "let_argument") {
    const name = need(token(node, "name"));
    return { kind: "modeArgument", mode: "let", place: { kind: "identifier", name: name.text, loc: name.loc }, ...token(node, "mutable") === undefined ? {} : { mutable: true }, loc: node.loc };
  }
  // eslint-disable-next-line no-use-before-define -- expressions nest
  if (node.kind !== "mut_argument") { return expression(context, node); }
  const place = need(child(node, "place"));
  if (place.kind === "expr_infix" || (place.kind === "expr_postfix" && operatorOf(place).kind === "brace_open")) { return fail(place.loc, "a mut argument passes a place, such as m.conn"); }
  return { kind: "modeArgument", mode: "mut", place: expressionAt(context, node, "place"), loc: node.loc };
};
const callArguments = (context: Context, node: TreeNode): readonly Expression[] => nodes(node, "arguments").map((item) => argument(context, item));

// The receiver and member of `a.b`.
const memberOf = (context: Context, node: TreeNode): { readonly receiver: Expression; readonly member: string } => ({ receiver: expressionAt(context, node, "operand"), member: text(need(child(node, "tail")), "name") });

// `f(x)`, with what its `{…}` or `[…]` gives before the `(`, and `a.b(x)`, whose meaning typing finds.
const call = (context: Context, { operand, ...applied }: ReturnType<typeof appliedImpls>, tail: TreeNode): Expression => {
  const rest = { ...applied, arguments: callArguments(context, tail) };
  if (isMember(operand)) {
    const target = memberOf(context, operand);
    return { kind: "dottedCall", ...target, ...rest, loc: target.receiver.loc };
  }
  // eslint-disable-next-line no-use-before-define -- expressions nest
  const callee = expression(context, operand);
  return { kind: "call", callee, ...rest, loc: callee.loc };
};

// The receiver and member a record's head names: `Point`, which is `Point.Point`, or `m.T`.
const recordTarget = (context: Context, operand: TreeNode): { readonly receiver: Expression; readonly member: string } | undefined => {
  // eslint-disable-next-line no-use-before-define -- expressions nest
  if (operand.kind === "ident_expr") { return { receiver: expression(context, operand), member: text(operand, "name") }; }
  return isMember(operand) ? memberOf(context, operand) : undefined;
};

// `Point { x: 1 }` builds a struct, which is `Point.Point { x: 1 }`; `m.T { … }` builds a variant.
const record = (context: Context, operand: TreeNode, node: TreeNode): Expression => {
  const [open, close] = tokens(node, "op");
  const target = recordTarget(context, operand);
  if (target === undefined) { return fail(need(open).loc, "only a name or a dotted name builds a record, such as Point { x: 1 } or Shape.Circle { r: 1 }"); }
  const written = braced(node);
  // An empty `{}`, or one that names impls with no call after it.
  if (written.length === 0 || namesImpls(written)) { return fail(need(written.length === 0 ? close : open).loc, written.length === 0 ? fieldless : "a {…} that names impls stands between a function and the arguments of its call"); }
  const values = written.map((field) => ({ name: text(field, "name"), value: expressionAt(context, field, "value"), loc: field.loc }));
  return { kind: "recordConstruction", ...target, fields: values, loc: target.receiver.loc };
};

const bracketed = (context: Context, operand: TreeNode, tail: TreeNode): Expression => {
  const rest = child(tail, "rest") ?? tail;
  if (rest.kind === "call_tail") { return call(context, appliedTypes(operand, tail), need(child(rest, "call"))); }
  // eslint-disable-next-line no-use-before-define -- expressions nest
  const receiver = expression(context, operand);
  if (tail.kind === "index_tail") { return { kind: "coreOperation", capability: "Index", member: "index", arguments: [receiver, expressionAt(context, tail, "index")], loc: receiver.loc }; }
  const prefix = { path: prefixPath(receiver, tail.loc), arguments: typeList(tail, "arguments") };
  return elements(context, need(child(rest, "body")), { prefix, loc: receiver.loc });
};

const member = (context: Context, operand: TreeNode, tail: TreeNode): Expression => {
  // eslint-disable-next-line no-use-before-define -- expressions nest
  const receiver = expression(context, operand);
  const position = token(tail, "position");
  if (position !== undefined) { return { kind: "position", receiver, index: Number(position.text), loc: receiver.loc }; }
  return { kind: "dottedAccess", receiver, member: text(tail, "name"), loc: receiver.loc };
};

// `Vec { … }` without brackets: an element literal whose prefix has no type arguments.
const prefixedElements = (context: Context, operand: TreeNode, node: TreeNode): Expression => {
  // eslint-disable-next-line no-use-before-define -- expressions nest
  const receiver = expression(context, operand);
  const prefix = { path: prefixPath(receiver, operatorOf(node).loc), arguments: undefined };
  return elements(context, need(child(node, "tail")), { prefix, loc: receiver.loc });
};

const postfix = (context: Context, node: TreeNode): Expression => {
  const operand = need(child(node, "operand"));
  switch (operatorOf(node).kind) {
    case "brace_open": { return record(context, operand, node); }
    case "paren_open": { return call(context, appliedImpls(operand), need(child(node, "tail"))); }
    case "bracket_open": { return bracketed(context, operand, need(child(node, "tail"))); }
    case "dot": { return member(context, operand, need(child(node, "tail"))); }
    default: { return prefixedElements(context, operand, node); }
  }
};

// `a && b`, or an arithmetic operator or `=`, the operators between operands that are no comparison.
const joined = (kind: string, left: Expression, right: Expression): Expression => {
  const connective = logical.get(kind);
  if (connective !== undefined) { return { kind: "logical", operator: connective, left, right, loc: left.loc }; }
  const operator = arithmetic.get(kind);
  return operator === undefined ? { kind: "assign", target: left, value: right, loc: left.loc } : { kind: "add", operator, left, right, loc: left.loc };
};

const infix = (context: Context, node: TreeNode): Expression => {
  const left = expressionAt(context, node, "lhs");
  const right = expressionAt(context, node, "rhs");
  const { kind, loc } = operatorOf(node);
  if (kind === "op_same" || kind === "arrow_thin") { return fail(loc, `${kind === "op_same" ? "===" : "->"} is written only in a condition`); }
  const comparison = comparisons.get(kind);
  if (comparison !== undefined) { return { kind: "comparison", operator: comparison, left, right, loc: left.loc }; }
  return joined(kind, left, right);
};

const parenExpression = (context: Context, node: TreeNode): Expression => {
  const items = expressions(context, node, "items");
  if (items.length === 0) { return { kind: "unit", loc: node.loc }; }
  return parenthesized(node, items) ?? { kind: "tuple", elements: items, loc: node.loc };
};

const matchExpression = (context: Context, node: TreeNode): Expression => ({
  kind: "match",
  subject: expressionAt(context, node, "subject"),
  arms: nodes(node, "arms").map((arm) => ({ pattern: pattern(need(child(arm, "pattern"))), guard: child(arm, "guard") === undefined ? undefined : expressionAt(context, arm, "guard"), body: expressionAt(context, arm, "body"), loc: arm.loc })),
  loc: node.loc,
});

const ifExpression = (context: Context, node: TreeNode): Expression => {
  const alternative = child(node, "alternative");
  return {
    kind: "if",
    condition: expressionAt(context, node, "condition"),
    consequent: expressionAt(context, node, "consequent"),
    // eslint-disable-next-line no-use-before-define -- expressions nest
    alternative: alternative === undefined ? undefined : expression(context, alternative),
    loc: node.loc,
  };
};

// `!a`, `-a` and `abort v`, the operators written before their operand.
const prefixExpression = (context: Context, node: TreeNode): Expression => {
  const operand = expressionAt(context, node, "operand");
  if (operatorOf(node).kind !== "op_minus") { return operatorOf(node).kind === "bang" ? { kind: "not", operand, loc: node.loc } : { kind: "abort", value: operand, loc: node.loc }; }
  if ((operand.kind === "integer" || operand.kind === "real") && !operand.text.startsWith("-")) { return { ...operand, text: `-${operand.text}`, loc: node.loc }; }
  return { kind: "negate", operand, loc: node.loc };
};

// The expressions an operator joins, and the rest.
const compound = (context: Context, node: TreeNode): Expression => {
  switch (node.kind) {
    case "expr_prefix": { return prefixExpression(context, node); }
    case "expr_infix": { return infix(context, node); }
    case "expr_postfix": { return postfix(context, node); }
    case "paren_expr": { return parenExpression(context, node); }
    default: { return fail(node.loc, "expected an expression"); }
  }
};

const expression = (context: Context, node: TreeNode): Expression => {
  switch (node.kind) {
    case "ident_expr": { return { kind: "identifier", name: text(node, "name"), loc: node.loc }; }
    case "number_expr": { return numberLiteral(need(token(node, "value"))); }
    case "string_expr":
    case "raw_string_expr": { return stringLiteral(context, node); }
    case "block_expr": { return statementsOf(context, nodes(node, "statements"), node.loc); }
    case "if_expr": { return ifExpression(context, node); }
    case "match_expr": { return matchExpression(context, node); }
    case "closure_expr": { return { kind: "closure", ...signature(need(child(node, "signature")), node.loc), body: expressionAt(context, node, "body") }; }
    case "elements_expr": { return elements(context, need(child(node, "body")), { prefix: undefined, loc: node.loc }); }
    default: { return compound(context, node); }
  }
};

export type { Context, ImplBody };
export { associatedType, attributes, expression, implBody, method, stringLiteral };

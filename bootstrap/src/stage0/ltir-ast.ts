// Reads LTIR and LMIR source with the stage0 parsers Langue generates from ltir.syn.langue and lmir.syn.langue, and
// Turns their lossless trees into the Program the rest of the compiler reads: the AST, locs included, that the
// Hand-written DeclarationParser built.
// eslint-disable-next-line import/no-namespace -- a parser is its module, which tree.ts takes whole.
import * as lmir from "#src/stage0/lmir.js";
// eslint-disable-next-line import/no-namespace -- a parser is its module, which tree.ts takes whole.
import * as ltir from "#src/stage0/ltir.js";
import type { BundleEntry, CapabilityArgument, CapabilityInstance, Comput, Declaration, FunctionDeclaration, HandlerCapability, LmirProgram, Loc, MatchCase, Parameter, Place, Program, Value, WithCapability, WithEntry } from "#src/syntax.ts";
import type { Parser, TreeNode } from "#src/stage0/tree.ts";
import { asComput, asValue, callee } from "#src/parse/slots.ts";
import { child, fail, flat, named, need, nodes, pattern, readEffects, readEntries, readInstance, readType, tag, tagText, text, token, tokens, typeParameters, valueName } from "#src/stage0/ltir-type-ast.ts";
import { errorMessage, parseWithoutTrivia } from "#src/stage0/tree.ts";
import { inlineOf, isInline } from "#src/inline.ts";
import type { Context } from "#src/stage0/ltir-type-ast.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import type { PlacedType } from "#src/stage0/placed-type.ts";
import type { WrittenAttribute } from "#src/inline.ts";
import { bug } from "#src/diagnostic.ts";
import { isValue } from "#src/syntax.ts";

type FunctionDefinition = Pick<Extract<Comput, { readonly kind: "function" }>, "typeParameters" | "effects" | "parameters" | "result" | "resultPlace" | "body">;

const valueOperators = ["roll", "unroll", "force", "return", "dup", "drop"] as const;

// eslint-disable-next-line no-use-before-define -- expressions nest
const term = (context: Context, node: TreeNode): Value | Comput => expression(context, node);
const comput = (context: Context, node: TreeNode, slot: string): Comput => asComput(term(context, node), slot, node.loc);
const value = (context: Context, node: TreeNode, slot: string): Value => asValue(term(context, node), slot, node.loc);
const values = (context: Context, node: TreeNode, slot: string): readonly Value[] => nodes(node, "arguments").map((item) => value(context, item, slot));

const parameter = (context: Context, node: TreeNode): Parameter => {
  const name = valueName(need(child(node, "name")));
  const source = child(node, "source");
  return { name: name.text, ...source === undefined ? {} : { source: tag(source) }, ...readType(context, need(child(node, "type_"))), loc: name.loc };
};
const parameters = (context: Context, node: TreeNode): readonly Parameter[] => nodes(node, "parameters").map((written) => parameter(context, written));

const resultOf = (context: Context, node: TreeNode): { readonly result: PlacedType["type"]; readonly resultPlace: PlacedType["place"] } => {
  const { type: result, place: resultPlace } = readType(context, need(child(node, "result")));
  return { result, resultPlace };
};

const functionDefinition = (context: Context, node: TreeNode): FunctionDefinition => ({
  typeParameters: typeParameters(child(node, "type_parameters")),
  effects: readEffects(context, child(node, "effects")),
  parameters: parameters(context, node),
  ...resultOf(context, node),
  body: comput(context, need(child(node, "body")), "the function body"),
});

const bundleEntries = (context: Context, node: TreeNode, slot: string): readonly BundleEntry[] => nodes(node, "entries").map((entry) => {
  const written = need(child(entry, "tag"));
  return { tag: tag(written), value: comput(context, need(child(entry, "value")), slot), loc: written.loc };
});

// Braces group a capability variable as they group any term, so printed LTIR parses back.
const capabilityVariable = (context: Context, node: TreeNode): CapabilityInstance & Place => node.kind === "braced_capability_variable" ? capabilityVariable(context, need(child(node, "variable"))) : readInstance(context, node);

const capabilityArguments = (context: Context, node: TreeNode | undefined): readonly CapabilityArgument[] => node === undefined ? [] : nodes(node, "arguments").map((argument) => {
  const written = readInstance(context, need(child(argument, "capability")));
  return { target: written, variable: capabilityVariable(context, need(child(argument, "variable"))), loc: written.loc };
});

const binding = (context: Context, node: TreeNode): WithCapability => {
  const name = need(token(node, "name"));
  return { name: name.text, ...readInstance(context, need(child(node, "capability"))), loc: name.loc };
};

const withEntry = (context: Context, node: TreeNode): WithEntry => {
  if (node.kind === "join_entry") {
    const name = need(token(node, "name"));
    return { kind: "joinEntry", name: name.text, parameters: parameters(context, node), joinBody: comput(context, need(child(node, "body")), "the join body"), loc: name.loc };
  }
  const bindings = nodes(node, "bindings").map((item) => binding(context, item));
  const handler = comput(context, need(child(node, "handler")), "the with handler");
  return { kind: "handlerEntry", bindings, handler, loc: handler.loc };
};

const withExpression = (context: Context, node: TreeNode): Comput => {
  const entries = nodes(node, "entries").map((entry) => withEntry(context, entry));
  return { kind: "with", entries, body: comput(context, need(child(node, "body")), "the with body"), loc: need(entries.at(0)).loc };
};

const letExpression = (context: Context, node: TreeNode): Comput => ({
  kind: "let",
  name: valueName(need(child(node, "name"))).text,
  value: comput(context, need(child(node, "value")), "the let value"),
  body: comput(context, need(child(node, "body")), "the let body"),
  loc: node.loc,
});

const handlerClause = (context: Context, clause: TreeNode): HandlerCapability => ({ ...readInstance(context, need(child(clause, "capability"))), entries: bundleEntries(context, clause, "a handler clause") });

const handlerExpression = (context: Context, node: TreeNode): Comput => ({
  kind: "handler",
  ...resultOf(context, node),
  capabilities: nodes(node, "clauses").map((clause) => handlerClause(context, clause)),
  loc: node.loc,
});

const perform = (context: Context, node: TreeNode): Comput => {
  const written = readInstance(context, need(child(node, "capability")));
  const operation = tag(need(child(node, "operation")));
  const capabilities = child(node, "capabilities");
  const given = capabilities === undefined ? {} : { capabilityArguments: capabilityArguments(context, capabilities) };
  return { kind: "perform", ...written, tag: operation, ...given, arguments: values(context, need(child(node, "arguments")), "an operation argument"), loc: node.loc };
};

// `thunk e`, `abort v`, and the operators that take one value.
const prefix = (context: Context, node: TreeNode): Value | Comput => {
  const operator = need(token(node, "op"));
  const operand = need(child(node, "operand"));
  switch (operator.text) {
    case "thunk": { return { kind: "thunk", body: comput(context, operand, "the thunk operand"), loc: operator.loc }; }
    case "abort": { return { kind: "abort", value: value(context, operand, "the abort value"), loc: operator.loc }; }
    default: {
      const kind = need(valueOperators.find((item) => item === operator.text));
      return { kind, value: value(context, operand, `the ${kind} operand`), loc: operator.loc };
    }
  }
};

// `f[T]{c: C}(x)` and its shorter forms: the type arguments, capability arguments and call arguments a call writes.
interface CallParts { readonly typeArguments: readonly TreeNode[]; readonly capabilities: TreeNode | undefined; readonly arguments: TreeNode }

const callParts = (node: TreeNode): CallParts => {
  const tails = nodes(node, "tail");
  const last = need(tails.at(-1));
  if (last.kind === "call_args") { return { typeArguments: [], capabilities: tails.length > 1 ? tails.at(0) : undefined, arguments: last }; }
  return { typeArguments: nodes(need(tails.at(0)), "arguments"), capabilities: child(last, "capabilities"), arguments: need(child(last, "arguments")) };
};

const call = (context: Context, node: TreeNode, head: Value | Comput): Comput => {
  const parts = callParts(node);
  const typeArguments = parts.typeArguments.map((item) => readType(context, item));
  const capabilities = capabilityArguments(context, parts.capabilities);
  const target = callee(head, node.loc);
  return { kind: "call", callee: target, typeArguments: typeArguments.map(({ type }) => type), places: typeArguments.map(({ place }) => place), capabilityArguments: capabilities, arguments: values(context, parts.arguments, "a call argument"), loc: head.loc };
};

const match = (context: Context, node: TreeNode, head: Value | Comput): Comput => {
  const scrutinee = asValue(head, "the match scrutinee", node.loc);
  const cases = nodes(need(child(node, "tail")), "cases").map((written): MatchCase => ({ pattern: pattern(need(child(written, "pattern"))), body: comput(context, need(child(written, "body")), "a match case body"), loc: written.loc }));
  return { kind: "match", value: scrutinee, cases, loc: need(token(node, "op")).loc };
};

// One postfix form on the expression before it: an assertion, a bundle access, a call or a match.
const postfix = (context: Context, node: TreeNode): Value | Comput => {
  const head = term(context, need(child(node, "operand")));
  const operator = need(token(node, "op"));
  switch (operator.kind) {
    case "colon": {
      const asserted = readType(context, need(child(node, "tail")));
      return isValue(head) ? { kind: "assertValue", value: head, ...asserted, loc: operator.loc } : { kind: "assertComput", value: head, ...asserted, loc: operator.loc };
    }
    case "keyword_match": { return match(context, node, head); }
    case "tag_open_one": case "tag_open": {
      return { kind: "bundleAccess", bundle: asComput(head, "the bundle access target", node.loc), tag: tagText(operator.text, need(child(node, "tail"))), loc: operator.loc };
    }
    default: { return call(context, node, head); }
  }
};

// The terms that are one word or one bracketed list: names, tags, tuples, jumps and bundles.
const atom = (context: Context, node: TreeNode): Value | Comput => {
  switch (node.kind) {
    case "name_expr": {
      const name = valueName(need(child(node, "name")));
      return { kind: "name", name: name.text, loc: name.loc };
    }
    case "tag_expr": { return { kind: "tag", value: tag(need(child(node, "tag"))), loc: node.loc }; }
    case "tuple_expr": { return { kind: "tuple", items: nodes(node, "items").map((item) => value(context, item, "a tuple item")), loc: node.loc }; }
    case "jump_expr": { return { kind: "jump", name: text(node, "name"), arguments: values(context, need(child(node, "arguments")), "a jump argument"), loc: node.loc }; }
    case "bundle_expr": { return { kind: "bundle", entries: bundleEntries(context, node, "a bundle entry"), loc: node.loc }; }
    default: { return bug(node.loc, `no LTIR expression is a ${node.kind}`); }
  }
};

const expression = (context: Context, node: TreeNode): Value | Comput => {
  switch (node.kind) {
    case "expr_postfix": { return postfix(context, node); }
    case "expr_prefix": { return prefix(context, node); }
    case "group_expr": { return term(context, need(child(node, "expr"))); }
    case "let_expr": { return letExpression(context, node); }
    case "with_expr": { return withExpression(context, node); }
    case "handler_expr": { return handlerExpression(context, node); }
    case "fn_expr": { return { kind: "function", aborts: token(node, "aborts") !== undefined, ...functionDefinition(context, need(child(node, "definition"))), loc: node.loc }; }
    case "perform_expr": { return perform(context, node); }
    default: { return atom(context, node); }
  }
};

const capabilityDeclaration = (context: Context, node: TreeNode): Declaration => {
  const name = need(token(node, "name"));
  if (name.text === "Abort") { fail(name.loc, "Abort is a builtin capability and cannot be declared"); }
  return { kind: "capabilityDeclaration", ...named(node), parameters: typeParameters(child(node, "type_parameters")), entries: readEntries(context, node, "operations"), loc: node.loc };
};

// An LMIR fn's attributes: inline alone, which the Lumo fn wrote (lmir.typ). LTIR's grammar has none.
const inlineAttribute = (node: TreeNode): Pick<FunctionDeclaration, "inline"> => {
  const attributes: readonly WrittenAttribute[] = nodes(node, "attributes").map((attribute) => ({ path: tokens(attribute, "path").map((item) => item.text), arguments: tokens(attribute, "arguments").map((item) => item.text), loc: attribute.loc }));
  const unknown = attributes.find((attribute) => !isInline(attribute));
  if (unknown !== undefined) { fail(unknown.loc, `unknown attribute ${unknown.path.join(".")}`); }
  const inline = inlineOf(attributes, fail);
  return inline === undefined ? {} : { inline };
};

const declaration = (context: Context, node: TreeNode): Declaration => {
  switch (node.kind) {
    case "type_decl": { const { type: body, place } = readType(context, need(child(node, "type_"))); return { kind: "typeDeclaration", ...named(node), parameters: typeParameters(child(node, "type_parameters")), body, place, loc: node.loc }; }
    case "cap_decl": { return capabilityDeclaration(context, node); }
    default: { return { kind: "functionDeclaration", ...inlineAttribute(node), aborts: token(node, "aborts") !== undefined, ...named(node), ...functionDefinition(context, need(child(node, "definition"))), loc: node.loc }; }
  }
};

// Where the old lexer's end-of-input token stood: just past the last character, one column per UTF-16 unit.
const endLoc = (input: string): Loc => {
  const lines = input.split("\n");
  return { line: lines.length, column: need(lines.at(-1)).length + 1 };
};

// The first parse error, in Langue's form (langue.typ, 오류): the names of the tokens expected and the one found.
const read = (parser: Readonly<Parser>, input: string): Program => {
  const { root, errors } = parseWithoutTrivia(parser, input);
  const error = errors.at(0);
  if (error !== undefined) { throw new LtirSyntaxError(error.loc, errorMessage(error)); }
  const context: Context = { tokens: flat(root), end: endLoc(input) };
  return { declarations: nodes(root, "declarations").map((node) => declaration(context, node)) };
};

export const readLtir = (input: string): Program => read(ltir, input);
export const readLmir = (input: string): LmirProgram => read(lmir, input);

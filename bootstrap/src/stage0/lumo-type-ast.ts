// The parts of reading the Lumo stage0 tree that the rest builds on: finding a node's children, numbers, types and
// Patterns.
import type { NamedPatternField, Parameter, Pattern, PatternFields, Signature, Type, TypeParameter } from "#src/lumo/syntax.ts";
import type { TreeChild, TreeNode, TreeToken } from "#src/stage0/tree.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { NumberLiteral } from "#src/lumo/lex/numbers.ts";
import type { SourceReader } from "#src/lumo/lex/source-reader.ts";
import { bug } from "#src/diagnostic.ts";
import { createSourceReader } from "#src/lumo/lex/source-reader.ts";
import { scanNumber } from "#src/lumo/lex/numbers.ts";

const fieldless = "a variant without fields is written without () or {}";

const fail = (loc: Loc, message: string): never => { throw new LumoSyntaxError(loc, message); };

const fields = (node: TreeNode, name: string): readonly TreeChild[] => node.children.filter((item) => item.field === name);
const nodes = (node: TreeNode, name: string): readonly TreeNode[] => fields(node, name).filter((item): item is TreeNode => item.type === "node");
const tokens = (node: TreeNode, name: string): readonly TreeToken[] => fields(node, name).filter((item): item is TreeToken => item.type === "token");
const child = (node: TreeNode, name: string): TreeNode | undefined => nodes(node, name).at(0);
const token = (node: TreeNode, name: string): TreeToken | undefined => tokens(node, name).at(0);
const need = <Item>(item: Item | undefined): Item => item ?? bug({ line: 1, column: 1 }, "the stage0 tree lacks a part its grammar requires");
const has = (node: TreeNode, kind: string): boolean => node.children.some((item) => item.type === "token" && item.kind === kind);
const ownToken = (node: TreeNode, kind: string): TreeToken => need(node.children.find((item): item is TreeToken => item.type === "token" && item.kind === kind));
// The node's own closing token: its last written `)`, `}` or `]`.
const closing = (node: TreeNode): TreeToken => need(node.children.findLast((item): item is TreeToken => item.type === "token" && !item.missing && item.kind.endsWith("_close")));
const text = (node: TreeNode, name: string): string => need(token(node, name)).text;
const texts = (node: TreeNode, name: string): readonly string[] => tokens(node, name).map((item) => item.text);

// A reader over a token's text that reports locs in the file and counts the units it took.
const readerAt = (source: string, loc: Loc): SourceReader & { readonly taken: () => number } => {
  const reader = createSourceReader(source);
  let taken = 0;
  const shift = (inner: Loc): Loc => inner.line === 1 ? { ...loc, column: loc.column + inner.column - 1 } : { ...loc, line: loc.line + inner.line - 1, column: inner.column };
  return { ...reader, take: (): string => { taken += 1; return reader.take(); }, loc: (): Loc => shift(reader.loc()), taken: (): number => taken };
};

const numberLiteral = (literal: TreeToken): NumberLiteral => scanNumber(readerAt(literal.text, literal.loc));

// The one item of `(x)`, which is x itself; `(x,)` is a tuple.
const parenthesized = <Item>(node: TreeNode, items: readonly Item[]): Item | undefined => items.length === 1 && !has(node, "comma") ? items[0] : undefined;

// === Types ===

// eslint-disable-next-line no-use-before-define -- types nest
const typeList = (node: TreeNode | undefined, name: string): readonly Type[] => node === undefined ? [] : nodes(node, name).map((item) => type(item));
const typeArguments = (node: TreeNode | undefined): readonly Type[] => typeList(node, "arguments");

const typeParameters = (node: TreeNode | undefined): readonly TypeParameter[] => node === undefined ? [] : nodes(node, "parameters").map((parameter) => {
  const name = need(token(parameter, "name"));
  return { name: name.text, bounds: typeList(parameter, "bounds"), loc: name.loc };
});

const parameterMode = (node: TreeNode | undefined): Parameter["mode"] => {
  if (node === undefined) { return "value"; }
  return has(node, "keyword_mut") ? "mut" : "let";
};
// eslint-disable-next-line no-use-before-define -- types nest
const parameter = (node: TreeNode): Parameter => ({ name: token(node, "name")?.text, type: type(need(child(node, "type_"))), mode: parameterMode(child(node, "mode")), loc: node.loc });

// The signature whose parts the node holds, with a unit result at loc when none is written.
const signature = (node: TreeNode, loc: Loc): Signature => {
  const result = child(node, "result");
  const parameters = nodes(node, "parameters").map((item) => parameter(item));
  // eslint-disable-next-line no-use-before-define -- types nest
  return { typeParameters: typeParameters(child(node, "type_parameters")), effects: typeList(child(node, "effects"), "effects"), parameters, result: result === undefined ? { kind: "unitType", loc } : type(result), loc };
};

const namedType = (node: TreeNode): Type => {
  let base: Type = { kind: "nameType", name: text(node, "name"), arguments: typeArguments(child(node, "arguments")), loc: node.loc };
  for (const projection of nodes(node, "projections")) {
    base = { kind: "projectionType", base, member: text(projection, "member"), arguments: typeArguments(child(projection, "arguments")), loc: node.loc };
  }
  return base;
};

// `[T; 4]`; the grammar takes any type or number after `;` so that this names what must stand there.
const arrayLength = (node: TreeNode | undefined): NumberLiteral | undefined => {
  if (node === undefined) { return undefined; }
  const value = token(node, "value");
  const length = value === undefined ? fail(node.loc, "expected an integer array length") : numberLiteral(value);
  return length.kind === "integer" ? length : fail(length.loc, "expected an integer array length");
};

const arrayType = (node: TreeNode): Type => {
  const length = arrayLength(child(node, "length"));
  // eslint-disable-next-line no-use-before-define -- types nest
  return { kind: "arrayType", element: type(need(child(node, "element"))), length, loc: node.loc };
};

const parenType = (node: TreeNode): Type => {
  const elements = typeList(node, "elements");
  if (elements.length === 0) { return { kind: "unitType", loc: node.loc }; }
  return parenthesized(node, elements) ?? { kind: "tupleType", elements, loc: node.loc };
};

const type = (node: TreeNode): Type => {
  switch (node.kind) {
    case "never_type": { return { kind: "neverType", loc: node.loc }; }
    case "box_type": { return { kind: "boxType", type: type(need(child(node, "inner"))), loc: node.loc }; }
    case "fn_type": { return { kind: "functionType", ...signature(node, node.loc) }; }
    case "array_type": { return arrayType(node); }
    case "paren_type": { return parenType(node); }
    case "named_type": { return namedType(node); }
    default: { return fail(node.loc, "expected a type"); }
  }
};

// === Patterns ===

// The items of a pattern list, with `..` allowed only at its end.
const patternItems = <Item>(items: readonly TreeNode[], item: (node: TreeNode) => Item): { readonly fields: readonly Item[]; readonly rest: Loc | undefined } => {
  const restAt = items.findIndex((node) => node.kind === "rest_pattern");
  if (restAt !== -1 && restAt !== items.length - 1) { return fail(need(items[restAt + 1]).loc, "expected the end of the pattern list after '..'"); }
  const kept = restAt === -1 ? items : items.slice(0, restAt);
  return { fields: kept.map((node) => item(node)), rest: restAt === -1 ? undefined : need(items[restAt]).loc };
};

const namedPatternField = (node: TreeNode): NamedPatternField => {
  const name = need(token(node, "name"));
  const written = child(node, "pattern");
  const mark = token(node, "mutable");
  if (mark !== undefined && written !== undefined) { return fail(mark.loc, `mut marks the name a pattern binds: write ${name.text}: mut and the name`); }
  // eslint-disable-next-line no-use-before-define -- patterns nest
  return { name: name.text, pattern: written === undefined ? { kind: "variablePattern", name: name.text, ...mark === undefined ? {} : { mutable: true }, loc: name.loc } : pattern(written), loc: name.loc };
};

const patternFields = (node: TreeNode | undefined, loc: Loc): PatternFields => {
  if (node === undefined) { return { kind: "unitFields", loc }; }
  const items = nodes(node, "items");
  if (items.length === 0) { return fail(closing(node).loc, fieldless); }
  // eslint-disable-next-line no-use-before-define -- patterns nest
  if (node.kind === "positional_pattern_fields") { return { kind: "positionalFields", loc, ...patternItems(items, pattern) }; }
  return { kind: "namedFields", loc, ...patternItems(items, namedPatternField) };
};

const parenPattern = (node: TreeNode): Pattern => {
  const items = nodes(node, "items");
  const single = items.length === 1 && items[0]?.kind !== "rest_pattern" ? parenthesized(node, items) : undefined;
  // eslint-disable-next-line no-use-before-define -- patterns nest
  return single === undefined ? { kind: "tuplePattern", ...patternItems(items, pattern), loc: node.loc } : pattern(single);
};

// `Point { x, .. }` and `Meters(m)` match a struct, as `Point.Point { x, .. }` does.
const pathPattern = (node: TreeNode): Pattern => {
  const path = texts(node, "path");
  const written = child(node, "fields");
  if (path.length === 1 && written === undefined) { return { kind: "variablePattern", name: need(path[0]), loc: node.loc }; }
  return { kind: "variantPattern", path: path.length === 1 ? [...path, ...path] : path, fields: patternFields(written, node.loc), loc: node.loc };
};

// A pattern's integer may be negative, as a discriminant's may.
const integerPattern = (node: TreeNode): Pattern => {
  const literal = numberLiteral(need(token(node, "value")));
  if (literal.kind !== "integer") { return fail(literal.loc, "expected an integer pattern"); }
  const magnitude = BigInt(literal.text.slice(0, literal.text.length - literal.suffix.length).replaceAll("_", ""));
  return { kind: "integerPattern", value: token(node, "negative") === undefined ? magnitude : -magnitude, suffix: literal.suffix, loc: node.loc };
};

const primaryPattern = (node: TreeNode): Pattern => {
  switch (node.kind) {
    case "wildcard_pattern": { return { kind: "wildcardPattern", loc: node.loc }; }
    case "mut_pattern": { return { kind: "variablePattern", name: text(node, "name"), mutable: true, loc: node.loc }; }
    case "number_pattern": { return integerPattern(node); }
    case "paren_pattern": { return parenPattern(node); }
    case "path_pattern": { return pathPattern(node); }
    default: { return fail(node.loc, "expected a pattern"); }
  }
};

// `A | B` reads as an or-pattern; one alternative alone is that pattern.
const pattern = (node: TreeNode): Pattern => {
  if (node.kind !== "pattern") { return primaryPattern(node); }
  const alternatives = nodes(node, "alternatives").map((alternative) => primaryPattern(alternative));
  return alternatives.length === 1 ? need(alternatives[0]) : { kind: "orPattern", alternatives, loc: node.loc };
};

export { child, closing, fail, fieldless, has, need, nodes, numberLiteral, ownToken, parenthesized, pattern, readerAt, signature, text, texts, token, tokens, type, typeList, typeParameters };

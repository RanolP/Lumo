// Reads Lumo source with the stage0 parser Langue generates from lumo.syn.langue, and turns its lossless tree into the
// Module the rest of the compiler reads: the same AST, locs included, that the hand-written parser built.
// eslint-disable-next-line import/no-namespace -- a parser is its module, which tree.ts takes whole.
import * as parser from "#src/stage0/lumo.js";
import type { Attribute, Declaration, DiscriminantValue, ImplDeclaration, Module, Type, TypeImplDeclaration, Variant, VariantFields } from "#src/lumo/syntax.ts";
import type { Context, ImplBody } from "#src/stage0/lumo-expression-ast.ts";
import type { TreeChild, TreeError, TreeNode, TreeToken } from "#src/stage0/tree.ts";
import { associatedType, attributes, expression, implBody, method, stringLiteral } from "#src/stage0/lumo-expression-ast.ts";
import { child, closing, fail, fieldless, need, nodes, numberLiteral, ownToken, signature, text, texts, token, type, typeList, typeParameters } from "#src/stage0/lumo-type-ast.ts";
import { condition, contracts } from "#src/stage0/lumo-condition-ast.ts";
import { errorMessage, parseWith, trivia } from "#src/stage0/tree.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import { Positions } from "#src/stage0/positions.ts";
import { isIdentifier } from "#src/lumo/lex/identifier.ts";

const abortMark = "only a cap's operations and the impl fns that implement them are written fn!";

// Langue's parse error (langue.typ, 오류): the names of the tokens expected and the one found.
const comparisons = new Set(["'<'", "'<='", "'>'", "'>='", "'=='", "'!='"]);
// The grammar reads `return` wherever a term may stand, but only an ensures clause accepts it, so it is not offered.
const offered = (error: TreeError): TreeError => ({ ...error, expected: error.expected.filter((name) => name !== "'return'") });
const treeError = (error: TreeError): Error => new LumoSyntaxError(error.loc, error.expected.length === 0 && comparisons.has(error.found) ? "comparisons do not chain; use parentheses" : errorMessage(offered(error)));

// What a declaration reads besides its node: the loc just after its last token, where some errors are reported, so a
// Declaration's tree does not depend on the one after it (tooling.typ, 위치).
interface Site { readonly context: Context; readonly next: Loc }

type TypeImplHeader = Pick<TypeImplDeclaration, "typeParameters" | "self" | "loc" | "extension">;

const functionDeclaration = (context: Context, node: TreeNode): Extract<Declaration, { readonly kind: "functionDeclaration" }> => {
  const { aborts, ...rest } = method(context, node);
  return aborts ? fail(rest.loc, abortMark) : { kind: "functionDeclaration", ...rest };
};

const isPrivate = (item: TreeNode): boolean => token(item, "private") !== undefined;
const fieldType = (item: TreeNode): Type => type(need(child(item, "type_")));

const variantFields = (node: TreeNode | undefined, loc: Loc): VariantFields => {
  if (node === undefined) { return { kind: "unitFields", loc }; }
  const items = nodes(node, "fields");
  if (items.length === 0) { return fail(closing(node).loc, fieldless); }
  if (node.kind === "positional_fields") { return { kind: "positionalFields", loc, fields: items.map((item) => ({ priv: isPrivate(item), type: fieldType(item), loc: item.loc })) }; }
  return { kind: "namedFields", loc, fields: items.map((item) => ({ priv: isPrivate(item), name: text(item, "name"), type: fieldType(item), loc: need(token(item, "name")).loc })) };
};

// `= -1` after a variant; only `-` and an unsuffixed integer, since Lumo has no subtraction to fold.
const integerDiscriminant = (node: TreeNode): bigint => {
  const value = numberLiteral(need(token(node, "value")));
  if (value.kind !== "integer" || value.suffix !== "") { return fail(value.loc, "expected an integer without a suffix"); }
  const magnitude = BigInt(value.text.replaceAll("_", ""));
  return token(node, "negative") === undefined ? magnitude : -magnitude;
};

// `= "red"` after a variant: a plain string, its escapes read.
const stringDiscriminant = (site: Site, node: TreeNode, loc: Loc): string => {
  const literal = stringLiteral(site.context, node);
  if (literal.kind !== "string" || literal.prefix !== "") { return fail(loc, "a discriminant string takes no prefix"); }
  return literal.parts.map((part) => {
    if (part.kind === "interpolation") { return fail(part.loc, "interpolation is not allowed in a discriminant"); }
    return part.value ?? fail(part.loc, "invalid escape in a discriminant");
  }).join("");
};

const booleans = new Map([["false", false], ["true", true]]);

const discriminantValue = (site: Site, node: TreeNode): DiscriminantValue => {
  const name = token(node, "name");
  if (name !== undefined) { return booleans.get(name.text) ?? fail(name.loc, "expected an integer, a string, false or true"); }
  const written = child(node, "text");
  return written === undefined ? integerDiscriminant(node) : stringDiscriminant(site, written, node.loc);
};

const discriminant = (site: Site, node: TreeNode | undefined): Variant["discriminant"] => node === undefined ? undefined : { value: discriminantValue(site, node), loc: node.loc };

const enumDeclaration = (site: Site, node: TreeNode): Declaration => ({
  kind: "enumDeclaration",
  name: text(node, "name"),
  typeParameters: typeParameters(child(node, "type_parameters")),
  variants: nodes(node, "variants").map((variant) => ({ name: text(variant, "name"), fields: variantFields(child(variant, "fields"), variant.loc), discriminant: discriminant(site, child(variant, "discriminant")), loc: variant.loc })),
  loc: node.loc,
});

// `struct Point { x: i64 }`, `struct Meters(i64)` and `struct Unit` are enums with one variant named as the type.
const structDeclaration = (site: Site, node: TreeNode): Declaration => {
  const name = text(node, "name");
  const written = child(node, "fields");
  const fieldsAt = written?.loc ?? site.next;
  const invariant = child(node, "condition");
  return { kind: "enumDeclaration", name, typeParameters: typeParameters(child(node, "type_parameters")), variants: [{ name, fields: variantFields(written, fieldsAt), discriminant: undefined, loc: node.loc }], ...invariant === undefined ? {} : { where: condition(invariant, (term) => expression(site.context, term)) }, loc: node.loc };
};

const operation = (site: Site, item: TreeNode): Extract<Declaration, { readonly kind: "capDeclaration" }>["operations"][number] => {
  const written = signature(need(child(item, "signature")), ownToken(item, "keyword_fn").loc);
  return { name: text(item, "name"), attributes: attributes(item), aborts: token(item, "aborts") !== undefined, ...written, ...contracts(item, (term) => expression(site.context, term)) };
};

const capDeclaration = (site: Site, node: TreeNode, marks: readonly Attribute[]): Declaration => {
  const members = nodes(node, "members");
  const operations = members.filter((item) => item.kind === "operation").map((item) => operation(site, item));
  return { kind: "capDeclaration", name: text(node, "name"), attributes: marks, typeParameters: typeParameters(child(node, "type_parameters")), supers: typeList(node, "supers"), associated: members.filter((item) => item.kind === "associated_type").map((item) => associatedType(item)), operations, loc: node.loc };
};

// The text of `import "a.b"`, which may hold neither escapes nor interpolations.
const importText = (site: Site, node: TreeNode): string => {
  const literal = stringLiteral(site.context, need(child(node, "path")));
  const parts = literal.kind === "string" ? literal.parts : [];
  return parts.map((part) => {
    if (part.kind === "interpolation") { return fail(part.loc, "interpolation is not allowed in an import path"); }
    return part.value ?? fail(part.loc, "escaped text is not allowed in an import path");
  }).join("");
};

const stringImport = (site: Site, node: TreeNode, loc: Loc): Declaration => {
  const path = importText(site, node).split(".");
  const after = node.children.find((item) => item.type === "token" && item.kind === "keyword_as")?.loc ?? site.next;
  if (path.includes("")) { return fail(after, "import path segments cannot be empty"); }
  const alias = token(node, "alias")?.text;
  if (!isIdentifier(path.at(-1) ?? "") && alias === undefined) { return fail(after, "an import path ending in a non-identifier requires 'as'"); }
  return { kind: "importDeclaration", path, alias, loc };
};

const importDeclaration = (site: Site, node: TreeNode): Declaration => {
  const target = need(child(node, "target"));
  if (target.kind === "import_string") { return stringImport(site, target, node.loc); }
  const alias = target.children.find((item) => item.type === "token" && item.kind === "keyword_as");
  return alias === undefined ? { kind: "importDeclaration", path: texts(target, "path"), alias: undefined, loc: node.loc } : fail(alias.loc, "an identifier import path cannot have an alias");
};

const optionalType = (node: TreeNode | undefined): Type | undefined => node === undefined ? undefined : type(node);

// `impl none_on_oom[T]() = AllocError abort Option[T] { … }`: after `=`, `Self: Cap`, or the cap alone when it has no Self.
const namedImpl = (context: Context, node: TreeNode, loc: Loc): ImplDeclaration => {
  const rest = need(child(node, "rest"));
  const written = type(need(child(rest, "written")));
  const capability = child(rest, "cap_");
  const body: ImplBody = implBody(context, need(child(rest, "body")));
  return { kind: "implDeclaration", name: text(node, "name"), typeParameters: typeParameters(child(node, "type_parameters")), effects: typeList(child(node, "effects"), "effects"), self: capability === undefined ? undefined : written, capability: capability === undefined ? written : type(capability), abort: optionalType(child(rest, "abort_")), ...body, loc };
};

// The named impls a type impl holds, which take its type parameters first.
const heldImpls = (site: Site, held: readonly TreeNode[], header: TypeImplHeader): readonly ImplDeclaration[] => {
  const first = held.at(0);
  if (header.extension && first !== undefined) { return fail(need(child(first, "impl_")).loc, "an ext impl holds no impls"); }
  return held.map((item): ImplDeclaration => {
    const impl = namedImpl(site.context, need(child(item, "impl_")), item.loc);
    return Object.assign(impl, { owner: header.self, typeParameters: [...header.typeParameters, ...impl.typeParameters] });
  });
};

// `impl[T] Option[T] { fn …; … }`: a type impl's fns and the named impls it holds.
const typeImpl = (site: Site, node: TreeNode, header: TypeImplHeader): TypeImplDeclaration => {
  const members = nodes(node, "members");
  if (members.some((item) => item.kind === "associated_type")) { return fail(site.next, "only a cap impl gives associated types"); }
  const methods = members.filter((item) => item.kind === "method").map((item) => method(site.context, item));
  const marked = methods.find((item) => item.aborts);
  if (marked !== undefined) { return fail(marked.loc, abortMark); }
  const impls = heldImpls(site, members.filter((item) => item.kind === "held_impl"), header);
  return { kind: "typeImplDeclaration", name: undefined, ...header, methods, impls };
};

const unnamedImpl = (site: Site, node: TreeNode, loc: Loc): Declaration => {
  const head = need(child(node, "head"));
  const body = need(child(node, "body"));
  const header = { typeParameters: typeParameters(child(head, "type_parameters")), self: type(need(child(head, "self"))), loc };
  const effects = typeList(child(head, "effects"), "effects");
  const capability = child(node, "cap_");
  if (capability !== undefined) { return { kind: "implDeclaration", name: undefined, ...header, effects, capability: type(capability), abort: undefined, ...implBody(site.context, body) }; }
  if (effects.length > 0) { return fail(body.loc, "a type impl's fns write their own effects; only a cap impl requires caps"); }
  return typeImpl(site, body, { ...header, extension: false });
};

const implDeclaration = (site: Site, node: TreeNode): Declaration => {
  const form = need(child(node, "form"));
  return form.kind === "named_impl" ? namedImpl(site.context, form, node.loc) : unnamedImpl(site, form, node.loc);
};

const extImplDeclaration = (site: Site, node: TreeNode): Declaration => {
  const head = need(child(node, "head"));
  const self = type(need(child(head, "self")));
  return typeImpl(site, need(child(node, "body")), { typeParameters: typeParameters(child(head, "type_parameters")), self, loc: node.loc, extension: true });
};

const plainDeclaration = (site: Site, node: TreeNode): Declaration => {
  switch (node.kind) {
    case "fn_decl": { return functionDeclaration(site.context, node); }
    case "enum_decl": { return enumDeclaration(site, node); }
    case "struct_decl": { return structDeclaration(site, node); }
    case "cap_decl": { return capDeclaration(site, node, []); }
    case "impl_decl": { return implDeclaration(site, node); }
    case "ext_impl_decl": { return extImplDeclaration(site, node); }
    case "alias_decl": { return { kind: "aliasDeclaration", name: text(node, "name"), typeParameters: typeParameters(child(node, "type_parameters")), type: type(need(child(node, "type_"))), loc: node.loc }; }
    case "import_decl": { return importDeclaration(site, node); }
    default: { return fail(node.loc, "expected a declaration"); }
  }
};

const declaration = (site: Site, item: TreeNode): Declaration => {
  const marks = attributes(item);
  const node = need(child(item, "declaration"));
  if (marks.length > 0 && node.kind === "fn_decl") { return { ...functionDeclaration(site.context, node), attributes: marks }; }
  if (marks.length > 0) { return node.kind === "cap_decl" ? capDeclaration(site, node, marks) : fail(node.loc, "only a cap, its operations or a fn take attributes"); }
  return plainDeclaration(site, node);
};

// A type impl's named impls are the module's impls.
const withHeld = (item: Declaration): readonly Declaration[] => item.kind === "typeImplDeclaration" ? [item, ...item.impls] : [item];

// The tokens under children in source order, trivia included.
const allTokens = (children: readonly TreeChild[]): readonly TreeToken[] => children.flatMap((item) => item.type === "token" ? [item] : allTokens(item.children));

const encoder = new TextEncoder();

// The loc just after a node's last written token that is not trivia.
const after = (node: TreeNode, positions: Readonly<Positions>): Loc | undefined => {
  const last = allTokens(node.children).findLast((item) => !item.missing && !trivia.has(item.kind));
  return last === undefined ? undefined : positions.loc(last.at + encoder.encode(last.text).length);
};

// The `/*` of the outermost block comment left open at the end. The comment mode reads the rest of the input as trivia,
// Which the parser skips, so only the reader can see the comment never closed.
const unclosedComment = (root: TreeNode): TreeToken | undefined => {
  const open: TreeToken[] = [];
  for (const item of allTokens(root.children)) {
    if (item.kind === "comment_open") { open.push(item); }
    if (item.kind === "comment_close") { open.pop(); }
  }
  return open.at(0);
};

// The first error in the tree. An unclosed comment swallows the rest of the input, so a parse error after its `/*` is its
// Doing.
const firstError = (root: TreeNode, errors: readonly TreeError[]): Error | undefined => {
  const error = errors.at(0);
  const comment = unclosedComment(root);
  if (comment !== undefined && (error === undefined || comment.at <= error.at)) { return new LumoSyntaxError(comment.loc, "unterminated block comment"); }
  return error === undefined ? undefined : treeError(error);
};

// A module's syntax tree; with an anchor, the source is one of its top-level declarations, and every loc is anchored to it.
export const readLumo = (source: string, anchor?: string): Module => {
  const positions = new Positions(source, anchor);
  const { root, errors } = parseWith(parser, positions);
  const error = firstError(root, errors);
  if (error !== undefined) { throw error; }
  const context: Context = { source, index: (at) => positions.index(at) };
  const eof = positions.loc(Number.POSITIVE_INFINITY);
  const items = nodes(root, "items");
  const declarations = items.flatMap((item) => withHeld(declaration({ context, next: after(item, positions) ?? eof }, item)));
  return { kind: "module", declarations, loc: { line: 1, column: 1 } };
};

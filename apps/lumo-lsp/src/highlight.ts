// Semantic tokens from the lossless tree: a token's kind and its place in the tree, its parent node and field, say what
// It is (tooling.typ, lumo-lsp). Errors leave the tree whole, so a file that does not parse is highlighted too.
import type { Located, Syntax } from "lumo-lint/src/syntax.ts";

const tokenTypes = ["keyword", "function", "parameter", "variable", "type", "enumMember", "property", "decorator", "string", "number", "comment", "operator", "typeParameter", "namespace"] as const;
const tokenModifiers = ["declaration"] as const;
type TokenType = (typeof tokenTypes)[number];
interface Kind { readonly type: TokenType; readonly declaration?: boolean }
// One highlighted span of one line: its line, start character and length in UTF-16 units.
interface Span { readonly line: number; readonly character: number; readonly length: number; readonly kind: Kind }

const declared = (type: TokenType): Kind => ({ type, declaration: true });
const plain = (type: TokenType): Kind => ({ type });

// The kind of a name by the node that declares it.
const declarations: Readonly<Partial<Record<string, Kind>>> = {
  fn_decl: declared("function"),
  method: declared("function"),
  operation: declared("function"),
  named_impl: declared("function"),
  parameter: declared("parameter"),
  let_argument: declared("variable"),
  type_parameter: declared("typeParameter"),
  enum_decl: declared("type"),
  struct_decl: declared("type"),
  cap_decl: declared("type"),
  alias_decl: declared("type"),
  associated_type: declared("type"),
  variant: declared("enumMember"),
  named_field: declared("property"),
  fn_type_parameter: plain("parameter"),
  field_pattern: plain("property"),
  field_value: plain("property"),
  named_type: plain("type"),
  projection: plain("type"),
  attribute: plain("decorator"),
  import_path: plain("namespace"),
  named_choice: plain("function"),
};

const byKind = (kind: string): Kind | undefined => {
  if (kind.startsWith("keyword_") || kind === "wildcard") { return plain("keyword"); }
  if (kind.startsWith("comment_")) { return plain("comment"); }
  if (kind === "lit_number" || kind === "position") { return plain("number"); }
  if (kind.startsWith("string_") || kind.startsWith("raw_")) { return kind.endsWith("interpolation") ? plain("operator") : plain("string"); }
  return kind.startsWith("op_") || kind.startsWith("arrow_") || ["bang", "dotdot"].includes(kind) ? plain("operator") : undefined;
};

const startsUpper = (text: string): boolean => /^\p{Lu}/u.test(text);

// The significant tokens around a name: the one after it, the one before it and the one before that.
interface Around { readonly next: Located | undefined; readonly previous: Located | undefined; readonly beforePrevious: Located | undefined }

// A name used in an expression or a pattern: a call's callee is a function, a capitalized name a type, a lowercase name
// After a type's `.` a variant, after a value's `.` a field, a lone name in a pattern a new variable, and else a variable.
const usedName = (located: Readonly<Located>, around: Readonly<Around>): Kind => {
  if (around.next?.token.kind === "paren_open") { return plain("function"); }
  if (startsUpper(located.token.text)) { return plain("type"); }
  if (around.previous?.token.kind === "dot") { return startsUpper(around.beforePrevious?.token.text ?? "") ? plain("enumMember") : plain("property"); }
  return located.ancestors.at(-1)?.kind === "path_pattern" ? declared("variable") : plain("variable");
};

const nameKind = (located: Readonly<Located>, around: Readonly<Around>): Kind => {
  const parent = located.ancestors.at(-1)?.kind ?? "";
  if (parent === "named_type") { return startsUpper(located.token.text) ? plain("type") : plain("namespace"); }
  return declarations[parent] ?? usedName(located, around);
};

// The spans of a token, one per line it covers: a block comment's text may span several lines.
const spansOf = (syntax: Readonly<Syntax>, located: Readonly<Located>, kind: Kind): readonly Span[] => {
  const pieces = located.token.text.split("\n");
  let offset = located.range.start;
  return pieces.flatMap((piece) => {
    const { line, character } = syntax.lines.position(offset);
    offset += piece.length + 1;
    return piece.length === 0 ? [] : [{ line, character, length: piece.length, kind }];
  });
};

// Each significant token's index, so a name finds its neighbours without a search.
const indices = new WeakMap<Readonly<Syntax>, ReadonlyMap<Located, number>>();
const indexOf = (syntax: Readonly<Syntax>, located: Readonly<Located>): number => {
  const known = indices.get(syntax) ?? new Map(syntax.significant.map((each, index) => [each, index]));
  indices.set(syntax, known);
  return known.get(located) ?? -1;
};

const kindOf = (syntax: Readonly<Syntax>, located: Readonly<Located>): Kind | undefined => {
  if (located.token.kind !== "ident") { return byKind(located.token.kind); }
  const index = indexOf(syntax, located);
  return nameKind(located, { next: syntax.significant.at(index + 1), previous: index > 0 ? syntax.significant.at(index - 1) : undefined, beforePrevious: index > 1 ? syntax.significant.at(index - 1 - 1) : undefined });
};

const spans = (syntax: Readonly<Syntax>): readonly Span[] => syntax.tokens.flatMap((located) => {
  const kind = located.token.missing ? undefined : kindOf(syntax, located);
  return kind === undefined ? [] : spansOf(syntax, located, kind);
});

// The LSP encoding: five numbers a span, its line and start relative to the span before it (LSP, semantic tokens).
const encode = (found: readonly Span[]): readonly number[] => {
  let [line, character] = [0, 0];
  return found.flatMap((span) => {
    const deltaLine = span.line - line;
    const deltaCharacter = deltaLine === 0 ? span.character - character : span.character;
    [line, character] = [span.line, span.character];
    return [deltaLine, deltaCharacter, span.length, tokenTypes.indexOf(span.kind.type), span.kind.declaration === true ? 1 : 0];
  });
};

const semanticTokens = (syntax: Readonly<Syntax>): readonly number[] => encode(spans(syntax));

const legend = { tokenTypes: [...tokenTypes], tokenModifiers: [...tokenModifiers] };

export { legend, semanticTokens, spans };
export type { Span };

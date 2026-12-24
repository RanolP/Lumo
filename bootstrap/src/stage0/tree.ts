// The lossless tree a stage0 parser gives, read into nodes and tokens with positions in the JavaScript string.
import type { Loc } from "#src/lumo/syntax-error.ts";
import { Node } from "#src/stage0/tree-node.ts";
import { Positions } from "#src/stage0/positions.ts";
import { Token } from "#src/stage0/tree-token.ts";

interface TreeToken { readonly type: "token"; readonly kind: string; readonly text: string; readonly at: number; readonly loc: Loc; readonly missing: boolean; readonly field: string | undefined }
interface TreeNode { readonly type: "node"; readonly kind: string; readonly children: readonly TreeChild[]; readonly field: string | undefined; readonly loc: Loc }
type TreeChild = TreeToken | TreeNode;
// Langue's parse error (langue.typ, 오류): where it happened, the names of the tokens expected there and the one found.
interface TreeError { readonly at: number; readonly loc: Loc; readonly expected: readonly string[]; readonly found: string }
interface Parsed { readonly root: TreeNode; readonly errors: readonly TreeError[] }

// What a stage0 parser's module exports (parser-api.lumo). Each declares its own Vec and Bytes, which only its length,
// Item and byte_length read, so here they are unknown; method syntax lets a module's narrower parameters stand for it.
/* eslint-disable typescript/method-signature-style -- property syntax would refuse the narrower parameters. */
interface Parser {
  parse(text: string): { readonly root: LumoNode; readonly errors: unknown };
  length(items: unknown): number;
  item(items: unknown, at: number): unknown;
  byte_length(bytes: unknown): number;
}
/* eslint-enable typescript/method-signature-style */
// The parts of langue_rt's tree as their Lumo types come to JavaScript.
interface LumoNode { readonly kind: string; readonly children: unknown }
interface LumoToken { readonly kind: string; readonly text: unknown; readonly at: number; readonly missing: boolean }
type LumoField = { readonly none: Readonly<Record<string, never>> } | { readonly some: { readonly 0: string } };
type LumoChild = { readonly token: { readonly 0: LumoToken; readonly 1: LumoField } } | { readonly node: { readonly 0: LumoNode; readonly 1: LumoField } };
interface LumoError { readonly at: number; readonly expected: unknown; readonly found: string }

const trivia: ReadonlySet<string> = new Set(["space", "comment_line", "comment_open", "comment_close", "comment_text"]);
// The byte offset of a node's first present token that is not trivia, or undefined when it has none.
const firstAt = (children: readonly TreeChild[]): number | undefined => {
  for (const child of children) {
    if (child.type === "node") {
      const at = firstAt(child.children);
      if (at !== undefined) { return at; }
    } else if (!child.missing && !trivia.has(child.kind)) { return child.at; }
  }
  return undefined;
};
const lastAt = (children: readonly TreeChild[]): number => {
  const last = children.at(-1);
  if (last === undefined) { return 0; }
  return last.type === "token" ? last.at : lastAt(last.children);
};

const fieldName = (field: LumoField): string | undefined => "some" in field ? field.some[0] : undefined;

class TreeReader {
  private readonly parser: Parser;
  private readonly positions: Readonly<Positions>;
  private readonly trivia: boolean;
  // One string for each token text, which a large input repeats many times.
  private readonly texts = new Map<string, string>();

  public constructor(parser: Readonly<Parser>, positions: Readonly<Positions>, keepTrivia: boolean) {
    this.parser = parser;
    this.positions = positions;
    this.trivia = keepTrivia;
  }

  public read(): Parsed {
    const { root, errors } = this.parser.parse(this.positions.source);
    return { root: this.node(root), errors: this.items<LumoError>(errors).map((error) => this.error(error)) };
  }

  // A Vec's items, of the type the parser's declarations give them.
  // eslint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the item type.
  private items<Item>(vector: unknown): readonly Item[] {
    // eslint-disable-next-line typescript/no-unsafe-type-assertion -- the generated declarations name the item type.
    return Array.from({ length: this.parser.length(vector) }, (_hole, at) => this.parser.item(vector, at) as Item);
  }

  private node(node: Readonly<LumoNode>, field?: string): TreeNode {
    const children: TreeChild[] = [];
    for (const child of this.items<LumoChild>(node.children)) {
      if ("node" in child) { children.push(this.node(child.node[0], fieldName(child.node[1]))); } else if (this.trivia || !trivia.has(child.token[0].kind)) { children.push(this.token(child.token[0], fieldName(child.token[1]))); }
    }
    const at = firstAt(children) ?? lastAt(children);
    // A copy holds just the children, where the array they were pushed onto holds room for more.
    return new Node(this.positions, { kind: node.kind, field, children: [...children] }, at);
  }

  private token({ kind, text, at, missing }: Readonly<LumoToken>, field: string | undefined): TreeToken {
    const end = at + this.parser.byte_length(text);
    const sliced = this.positions.source.slice(this.positions.index(at), this.positions.index(end));
    const shared = this.texts.get(sliced) ?? sliced;
    this.texts.set(shared, shared);
    return new Token(this.positions, { kind, text: shared, at, missing, field });
  }

  private error({ at, expected, found }: Readonly<LumoError>): TreeError {
    return { at, loc: this.positions.loc(at), expected: this.items<string>(expected), found };
  }
}

// Runs a stage0 parser on the source the positions are of.
const parseWith = (parser: Readonly<Parser>, positions: Readonly<Positions>): Parsed => new TreeReader(parser, positions, true).read();

// The same tree without its trivia tokens, for a reader that skips them.
const parseWithoutTrivia = (parser: Readonly<Parser>, source: string): Parsed => new TreeReader(parser, new Positions(source), false).read();

// Langue reports no expected names where a non-associative row repeats, as in `1 < 2 < 3`.
const errorMessage = (error: TreeError): string => error.expected.length === 0 ? `unexpected ${error.found}` : `expected ${error.expected.join(", ")}, found ${error.found}`;

export { errorMessage, parseWith, parseWithoutTrivia, trivia };
export type { Parsed, Parser, TreeChild, TreeError, TreeNode, TreeToken };

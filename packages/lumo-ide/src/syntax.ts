// The lossless Lumo tree the bootstrap's Langue parser builds, with its tokens' places as UTF-16 offsets, and walks over it
// That know each token's ancestors (tooling.typ, 기반).
import type { TreeError, TreeNode, TreeToken } from "lumo-bootstrap/src/stage0/tree.ts";
import { errorMessage, parseWith } from "lumo-bootstrap/src/stage0/tree.ts";
import { LineIndex } from "#ide/text.ts";
import { Positions } from "lumo-bootstrap/src/stage0/positions.ts";
import type { Queries } from "lumo-bootstrap/src/query.ts";
import type { Range } from "#ide/text.ts";
import { computing } from "lumo-bootstrap/src/query.ts";
import { main } from "lumo-bootstrap/src/stage0/lumo.js";

// The name of the Lumo parser's Host cap, which bootstrap/src/stage0/lumo-ast.ts hands the tree builder under.
const hostKey = "_L11stage0_lumo4Host";

// A token with its range in the text and the nodes it is inside, outermost first.
interface Located { readonly token: TreeToken; readonly range: Range; readonly ancestors: readonly TreeNode[] }
interface SyntaxError { readonly range: Range; readonly message: string }

const triviaKinds: ReadonlySet<string> = new Set(["space", "comment_line", "comment_open", "comment_close", "comment_text"]);

const isTrivia = (token: Readonly<TreeToken>): boolean => triviaKinds.has(token.kind);

// Every token under root in text order, each with its range and ancestors.
const collect = (root: Readonly<TreeNode>, positions: Readonly<Positions>): readonly Located[] => {
  const found: Located[] = [];
  const walk = (node: Readonly<TreeNode>, ancestors: readonly TreeNode[]): void => {
    const inside = [...ancestors, node];
    for (const child of node.children) {
      if (child.type === "node") { walk(child, inside); } else {
        const start = positions.index(child.at);
        found.push({ token: child, range: { start, end: start + child.text.length }, ancestors: inside });
      }
    }
  };
  walk(root, []);
  return found;
};

const syntaxError = (error: Readonly<TreeError>, text: string, positions: Readonly<Positions>): SyntaxError => {
  const start = positions.index(error.at);
  const token = /^\S+/u.exec(text.slice(start))?.[0] ?? "";
  return { range: { start, end: start + Math.max(token.length, 1) }, message: errorMessage(error) };
};

class Syntax {
  public readonly root: TreeNode;
  public readonly lines: Readonly<LineIndex>;
  public readonly errors: readonly SyntaxError[];
  // Every token, trivia and missing ones among them, in text order, and those that are neither.
  public readonly tokens: readonly Located[];
  public readonly significant: readonly Located[];

  public constructor(text: string) {
    this.lines = new LineIndex(text);
    const positions = new Positions(text);
    const parsed = parseWith(main, hostKey, positions);
    this.root = parsed.root;
    this.errors = parsed.errors.map((error) => syntaxError(error, text, positions));
    this.tokens = collect(parsed.root, positions);
    this.significant = this.tokens.filter((located) => !located.token.missing && !isTrivia(located.token));
  }
}

// About how many UTF-16 units of memory a tree takes for each unit of its text, as measured on core's largest file.
const unitsPerUnit = 85;

/**
 * A text's tree, a query kept in memory only, so the passes over one file in one process build it once.
 * @param {string} text - The text.
 * @param {Queries} queries - The handler; without one, the tree is built anew.
 * @returns {Syntax} The tree.
 */
const syntaxOf = (text: string, queries: Queries = computing): Syntax => queries.run({ kind: "lumo.syntax", key: text, compute: () => new Syntax(text), size: () => text.length * unitsPerUnit });

// The innermost ancestor of a token, or undefined at the top.
const parentOf = (located: Readonly<Located>): TreeNode | undefined => located.ancestors.at(-1);

export { Syntax, isTrivia, parentOf, syntaxOf };
export type { Located, SyntaxError };

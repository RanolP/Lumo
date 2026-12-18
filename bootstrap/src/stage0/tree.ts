// The lossless tree a stage0 parser hands over through host.lumo's Host cap, with positions in the JavaScript string.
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

// Each cap operation takes the evidence thunk first; host.lumo's operations need none, so it goes unused.
type Evidence = unknown;
interface HostOperations {
  readonly text: (evidence: Evidence) => string;
  readonly open: (evidence: Evidence, kind: string) => [];
  readonly close: (evidence: Evidence) => [];
  readonly label: (evidence: Evidence, field: string) => [];
  readonly token: (...operands: readonly [Evidence, string, number, number]) => [];
  readonly missing: (evidence: Evidence, kind: string, at: number) => [];
  readonly expected: (evidence: Evidence, name: string) => [];
  readonly error: (evidence: Evidence, at: number, found: string) => [];
}
// A generated parser's main, whose Host parameter names that parser's own cap; parseWith hands it the tree builder.
type Main = (host: never) => unknown;

const trivia: ReadonlySet<string> = new Set(["space", "comment_line", "comment_open", "comment_close", "comment_text"]);
// One string for each kind and field name, which every token and node would otherwise slice anew.
const names = new Map<string, string>();
const name = (value: string): string => {
  const known = names.get(value) ?? value.slice(value.lastIndexOf(".") + 1);
  names.set(value, known);
  return known;
};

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

interface Open { readonly kind: string; readonly field: string | undefined; readonly children: TreeChild[] }

class TreeBuilder {
  public readonly errors: TreeError[] = [];
  private readonly root: TreeChild[] = [];
  private readonly stack: Open[] = [];
  private field: string | undefined = undefined;
  private expected: string[] = [];
  private readonly positions: Readonly<Positions>;
  private readonly source: string;
  private readonly trivia: boolean;
  // One string for each token text, which a large input repeats many times.
  private readonly texts = new Map<string, string>();

  public constructor(positions: Readonly<Positions>, keepTrivia: boolean) {
    this.source = positions.source;
    this.positions = positions;
    this.trivia = keepTrivia;
  }

  // Runs a stage0 parser's main, with key naming the parser's Host cap, and gives the tree it built.
  public run(main: Main, key: string): Parsed {
    const host = (): Readonly<Record<string, HostOperations>> => ({ [key]: this.operations() });
    Reflect.apply(main, undefined, [host]);
    return { root: this.tree(), errors: this.errors };
  }

  public tree(): TreeNode {
    const file = this.root.at(0);
    if (file?.type !== "node") { throw new Error("internal error: the stage0 parser gave no tree"); }
    return file;
  }

  public operations(): HostOperations {
    return {
      text: (): string => this.source,
      open: (_evidence, kind): [] => { this.stack.push({ kind: name(kind), field: this.taken(), children: [] }); return []; },
      close: (): [] => { this.close(); return []; },
      label: (_evidence, field): [] => { this.field = name(field); return []; },
      token: (...[, kind, at, length]: readonly [Evidence, string, number, number]): [] => { this.token(kind, at, at + length); return []; },
      missing: (_evidence, kind, at): [] => { this.push(new Token(this.positions, { kind: name(kind), text: "", at, missing: true, field: this.taken() })); return []; },
      expected: (_evidence, expectation): [] => { this.expected.push(expectation); return []; },
      error: (_evidence, at, found): [] => { this.errors.push({ at, loc: this.positions.loc(at), expected: this.expected, found }); this.expected = []; return []; },
    };
  }

  private close(): void {
    const node = this.stack.pop();
    if (node === undefined) { return; }
    const at = firstAt(node.children) ?? lastAt(node.children);
    // A copy holds just the children, where the array they were pushed onto holds room for more.
    this.push(new Node(this.positions, { kind: node.kind, field: node.field, children: [...node.children] }, at));
  }

  private token(kind: string, at: number, end: number): void {
    const short = name(kind);
    if (!this.trivia && trivia.has(short)) { return; }
    const sliced = this.source.slice(this.positions.index(at), this.positions.index(end));
    const text = this.texts.get(sliced) ?? sliced;
    this.texts.set(text, text);
    this.push(new Token(this.positions, { kind: short, text, at, missing: false, field: this.taken() }));
  }

  private push(child: TreeChild): void { (this.stack.at(-1)?.children ?? this.root).push(child); }

  private taken(): string | undefined {
    const { field } = this;
    this.field = undefined;
    return field;
  }
}

// Runs a stage0 parser's main on the source the positions are of, with key naming the parser's Host cap.
const parseWith = (main: Main, key: string, positions: Readonly<Positions>): Parsed => new TreeBuilder(positions, true).run(main, key);

// The same tree without its trivia tokens, for a reader that skips them.
const parseWithoutTrivia = (main: Main, key: string, source: string): Parsed => new TreeBuilder(new Positions(source), false).run(main, key);

// Langue reports no expected names where a non-associative row repeats, as in `1 < 2 < 3`.
const errorMessage = (error: TreeError): string => error.expected.length === 0 ? `unexpected ${error.found}` : `expected ${error.expected.join(", ")}, found ${error.found}`;

export { errorMessage, parseWith, parseWithoutTrivia, trivia };
export type { Main, Parsed, TreeChild, TreeError, TreeNode, TreeToken };

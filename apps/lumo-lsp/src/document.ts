// An open document: its URI, path, version, text, and the tree of that text, parsed once (tooling.typ, 메모리와 실행).
import { LineIndex } from "lumo-lint/src/text.ts";
import type { LspDiagnostic } from "#lsp/lsp-diagnostic.ts";
import type { Position } from "lumo-lint/src/text.ts";
import { Syntax } from "lumo-lint/src/syntax.ts";
import { syntaxPass } from "lumo-lint/src/analyze.ts";
import { toLsp } from "#lsp/lsp-diagnostic.ts";

interface Change { readonly range?: { readonly start: Position; readonly end: Position }; readonly text: string }

// A file URI's path, as fileURLToPath gives it on POSIX: percent escapes decoded.
const pathOf = (uri: string): string => decodeURIComponent(new URL(uri).pathname);

// The text after one change: a change with a range replaces it, one without replaces the whole text.
const apply = (text: string, change: Readonly<Change>): string => {
  if (change.range === undefined) { return change.text; }
  const lines = new LineIndex(text);
  return text.slice(0, lines.offset(change.range.start)) + change.text + text.slice(lines.offset(change.range.end));
};

class Document {
  public readonly uri: string;
  public readonly path: string;
  public readonly version: number;
  public readonly text: string;
  public readonly syntax: Readonly<Syntax>;

  public constructor(uri: string, version: number, text: string) {
    this.uri = uri;
    this.path = pathOf(uri);
    this.version = version;
    this.text = text;
    this.syntax = new Syntax(text);
  }

  // The syntax pass's diagnostics, which need only the tree.
  public get diagnostics(): readonly LspDiagnostic[] {
    const { syntax } = this;
    return syntaxPass(this.path, syntax).map((diagnostic) => toLsp(diagnostic, syntax.lines));
  }

  // The document after changes, in order.
  public changed(version: number, changes: readonly Change[]): Document {
    let { text } = this;
    for (const change of changes) { text = apply(text, change); }
    return new Document(this.uri, version, text);
  }
}

export { Document };
export type { Change };

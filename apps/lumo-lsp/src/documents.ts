// The open documents by URI (tooling.typ, 메모리와 실행). Closing a document forgets it.
import type { Document } from "#lsp/document.ts";

class Documents {
  private readonly open = new Map<string, Document>();

  public get all(): readonly Document[] { return [...this.open.values()]; }

  public get(uri: string): Document | undefined { return this.open.get(uri); }

  public set(document: Readonly<Document>): void { this.open.set(document.uri, document); }

  public delete(uri: string): void { this.open.delete(uri); }

  public byPath(path: string): Document | undefined { return this.all.find((document: Readonly<Document>) => document.path === path); }
}

export { Documents };

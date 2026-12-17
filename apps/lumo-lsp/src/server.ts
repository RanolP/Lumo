// The Lumo language server (tooling.typ, lumo-lsp): document sync, semantic tokens, diagnostics and formatting. The syntax
// Pass answers at once from the document's tree; the typed pass runs in the checker's worker and joins it when it ends.
import type { Json, Message, Outbox } from "#lsp/rpc.ts";
import { legend, semanticTokens } from "#lsp/semantic-tokens.ts";
import type { Change } from "#lsp/document.ts";
import { Checker } from "#lsp/checker.ts";
import { Document } from "#lsp/document.ts";
import { Documents } from "#lsp/documents.ts";
import type { LspDiagnostic } from "#lsp/lsp-diagnostic.ts";
import type { TypeResult } from "#lsp/checker.ts";
import { format } from "lumo-ide/src/fmt.ts";

// How long typing must pause before a type check starts.
const settle = 300;
const methodNotFound = -32_601;

interface Params { readonly textDocument: { readonly uri: string; readonly version?: number; readonly text?: string }; readonly contentChanges?: readonly Change[] }

const isParams = (value: unknown): value is Params => typeof value === "object" && value !== null && "textDocument" in value;

// A file URI for a path, its characters escaped as file URIs escape them.
const uriOf = (path: string): string => `file://${path.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;

const capabilities = {
  capabilities: {
    positionEncoding: "utf-16",
    textDocumentSync: { openClose: true, change: 2, save: { includeText: false } },
    semanticTokensProvider: { legend, full: true, range: false },
    documentFormattingProvider: true,
  },
  serverInfo: { name: "lumo-lsp", version: "0.1.0" },
};

// The edits that format a document: one that replaces it all, or none when it is formatted or does not parse.
const formatting = (document: Readonly<Document>): Json => {
  const formatted = format(document.syntax);
  if (formatted === undefined || formatted === document.text) { return []; }
  const { lines } = document.syntax;
  return [{ range: { start: lines.position(0), end: lines.position(document.text.length) }, newText: formatted }];
};

class Server {
  private readonly connection: Readonly<Outbox>;
  private readonly exit: (code: number) => void;
  private readonly documents = new Documents();
  // The typed pass's diagnostics by path, from the last check that ended.
  private readonly typed = new Map<string, readonly LspDiagnostic[]>();
  private readonly checker = new Checker((result) => { this.checked(result); });
  private shutdown = false;

  public constructor(connection: Readonly<Outbox>, exit: (code: number) => void) {
    this.connection = connection;
    this.exit = exit;
  }

  public handle(message: Readonly<Message>): void {
    const params = isParams(message.params) ? message.params : undefined;
    if (message.method === undefined) { return; }
    if (message.id === undefined) { this.notification(message.method, params); } else { this.request(message.id, message.method, params); }
  }

  private request(id: number | string, method: string, params: Readonly<Params> | undefined): void {
    const document = params === undefined ? undefined : this.documents.get(params.textDocument.uri);
    const answers: Readonly<Partial<Record<string, () => Json>>> = {
      initialize: () => capabilities,
      shutdown: () => this.stop(),
      "textDocument/semanticTokens/full": () => (document === undefined ? null : { data: semanticTokens(document.syntax) }),
      "textDocument/formatting": () => (document === undefined ? null : formatting(document)),
    };
    const answer = answers[method];
    if (answer === undefined) { this.connection.fail(id, { code: methodNotFound, message: `${method} is not supported` }); } else { this.connection.respond(id, answer()); }
  }

  private notification(method: string, params: Readonly<Params> | undefined): void {
    if (method === "exit") { this.exit(this.shutdown ? 0 : 1); }
    if (params === undefined) { return; }
    const { uri, version, text } = params.textDocument;
    const handlers: Readonly<Partial<Record<string, () => void>>> = {
      "textDocument/didOpen": () => { this.opened(new Document(uri, version ?? 0, text ?? "")); },
      "textDocument/didChange": () => { this.edited(uri, params); },
      "textDocument/didSave": () => { this.check(uri, 0); },
      "textDocument/didClose": () => { this.closed(uri); },
    };
    handlers[method]?.();
  }

  private stop(): null {
    this.shutdown = true;
    this.checker.stop();
    return null;
  }

  private opened(document: Readonly<Document>): void {
    this.documents.set(document);
    this.publish(document.path);
    this.check(document.uri, 0);
  }

  private edited(uri: string, params: Readonly<Params>): void {
    const document = this.documents.get(uri);
    if (document === undefined) { return; }
    const changed = document.changed(params.textDocument.version ?? document.version + 1, params.contentChanges ?? []);
    this.documents.set(changed);
    this.publish(changed.path);
    this.check(uri, settle);
  }

  private closed(uri: string): void {
    const document = this.documents.get(uri);
    this.documents.delete(uri);
    if (document !== undefined) { this.typed.delete(document.path); }
    this.connection.notify("textDocument/publishDiagnostics", { uri, diagnostics: [] });
  }

  private check(uri: string, delay: number): void {
    const document = this.documents.get(uri);
    if (document === undefined) { return; }
    this.checker.schedule(document.path, () => this.documents.all.map((open: Readonly<Document>) => [open.path, open.text] as const), delay);
  }

  // A check's diagnostics replace the last ones of each file it covered; a closed file it no longer covers is cleared.
  private checked(result: Readonly<TypeResult>): void {
    const covered = new Set(result.files.map((file) => file.path));
    const cleared = [...this.typed.keys()].filter((path) => !covered.has(path) && this.documents.byPath(path) === undefined);
    for (const path of cleared) { this.typed.set(path, []); }
    for (const file of result.files) { this.typed.set(file.path, file.diagnostics); }
    for (const path of [...covered, ...cleared]) { this.publish(path); }
    for (const path of cleared) { this.typed.delete(path); }
  }

  // The syntax pass of an open document joined with the last typed pass of its file. While the document does not parse, the
  // Typed pass is left out: its ranges are of an older text, and the syntax errors say what is wrong.
  private publish(path: string): void {
    const document = this.documents.byPath(path);
    const fast = document === undefined ? [] : document.diagnostics;
    const slow = document !== undefined && document.syntax.errors.length > 0 ? [] : this.typed.get(path) ?? [];
    this.connection.notify("textDocument/publishDiagnostics", { uri: document?.uri ?? uriOf(path), diagnostics: [...fast, ...slow] });
  }
}

export { Server };

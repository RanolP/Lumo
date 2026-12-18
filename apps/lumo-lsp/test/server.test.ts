import { mkdtemp, writeFile } from "node:fs/promises";
import type { Message } from "#lsp/rpc.ts";
import type { Session } from "./client.ts";
import assert from "node:assert/strict";
import { legend } from "#lsp/semantic-tokens.ts";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { withServer } from "./client.ts";

interface Published { readonly uri: string; readonly diagnostics: readonly { readonly message: string; readonly range: { readonly start: { readonly line: number; readonly character: number } } }[] }

const directory = await mkdtemp(path.join(os.tmpdir(), "lumo-lsp-"));
const file = path.join(directory, "main.lumo");
const uri = `file://${file}`;
const document = { textDocument: { uri } };
const formattingOptions = { ...document, options: { tabSize: 2, insertSpaces: true } };

const published = (message: Readonly<Message>): message is Message & { readonly params: Published } => message.method === "textDocument/publishDiagnostics";

// Each diagnostic a message publishes for the file, as `line:character message`, once wanted holds for their messages.
const diagnosticsWhere = async (session: Readonly<Session>, wanted: (messages: readonly string[]) => boolean): Promise<readonly string[]> => {
  const found = await session.next((message) => published(message) && message.params.uri === uri && wanted(message.params.diagnostics.map((diagnostic) => diagnostic.message)));
  return published(found) ? found.params.diagnostics.map((diagnostic) => `${diagnostic.range.start.line}:${diagnostic.range.start.character} ${diagnostic.message}`) : [];
};

// Writes the file, so the server reads the package it is in as on disk, and serves it opened.
const serving = async (text: string, body: (session: Readonly<Session>) => Promise<void>): Promise<void> => {
  await writeFile(file, text);
  await withServer({ uri, text }, body);
};

// The numbers LSP gives each semantic token.
const fields = 5;

// Semantic tokens decoded back to `line:character text type`, one modifier shown as `*`.
const decoded = (text: string, data: readonly number[]): readonly string[] => {
  const lines = text.split("\n");
  const found: string[] = [];
  let [line, character] = [0, 0];
  for (let index = 0; index < data.length; index += fields) {
    const [deltaLine = 0, deltaCharacter = 0, length = 0, type = 0, modifiers = 0] = data.slice(index);
    [line, character] = [line + deltaLine, deltaLine === 0 ? character + deltaCharacter : deltaCharacter];
    found.push(`${line}:${character} ${lines[line]?.slice(character, character + length) ?? ""} ${legend.tokenTypes[type] ?? ""}${modifiers === 0 ? "" : "*"}`);
  }
  return found;
};

const stopped = async (session: Readonly<Session>): Promise<unknown> => {
  await session.request("shutdown");
  session.notify("exit");
  const code = await session.exited();
  return code;
};

await test("publishes syntax rules at once and the type check's findings when it ends", async () => {
  await serving("fn Main(): i32 = {\n  let y = 2;\n  0\n}\n", async (session) => {
    assert.deepEqual(await diagnosticsWhere(session, (messages) => messages.length > 0), ["0:3 Main should be snake_case"]);
    assert.deepEqual(await diagnosticsWhere(session, (messages) => messages.length > 1), ["0:3 Main should be snake_case", "1:6 y is never read; remove it or name it _y"]);
    assert.equal(await stopped(session), 0);
  });
});

await test("edits in UTF-16 ranges are applied in order, and the type error they make is published", async () => {
  await serving("fn main(): i32 = {\n  // 😀\n  let y = 2;\n  y\n}\n", async (session) => {
    session.notify("textDocument/didChange", { textDocument: { uri, version: 2 }, contentChanges: [{ range: { start: { line: 1, character: 7 }, end: { line: 1, character: 7 } }, text: "!  " }, { range: { start: { line: 3, character: 2 }, end: { line: 3, character: 3 } }, text: "zz" }] });
    assert.deepEqual(await diagnosticsWhere(session, (messages) => messages.some((message) => message.startsWith("unknown"))), ["3:2 unknown name zz"]);
    const edits = await session.request("textDocument/formatting", formattingOptions);
    assert.deepEqual(edits, [{ range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } }, newText: "fn main(): i32 = {\n  // 😀!\n  let y = 2;\n  zz\n}\n" }]);
  });
});

await test("highlights a file that does not parse", async () => {
  const text = "fn f( = 1 // c\n";
  await serving(text, async (session) => {
    const tokens = await session.request("textDocument/semanticTokens/full", document);
    const data = typeof tokens === "object" && tokens !== null && "data" in tokens && Array.isArray(tokens.data) ? tokens.data.map(Number) : [];
    assert.deepEqual(decoded(text, data), ["0:0 fn keyword", "0:3 f function*", "0:6 = operator", "0:8 1 number", "0:10 // c comment"]);
  });
});

await test("formats the whole document with one edit", async () => {
  await serving("fn f(a:i32): i32 = {\na\n}  \n", async (session) => {
    const edits = await session.request("textDocument/formatting", formattingOptions);
    assert.deepEqual(edits, [{ range: { start: { line: 0, character: 0 }, end: { line: 3, character: 0 } }, newText: "fn f(a: i32): i32 = {\n  a\n}\n" }]);
  });
});

await test("an unknown request is an error, and exit without shutdown ends with 1", async () => {
  await serving("fn main() = ()\n", async (session) => {
    const response = await session.exchange("textDocument/hover", { ...document, position: { line: 0, character: 0 } });
    assert.deepEqual(response.error, { code: -32_601, message: "textDocument/hover is not supported" });
    session.notify("exit");
    assert.equal(await session.exited(), 1);
  });
});

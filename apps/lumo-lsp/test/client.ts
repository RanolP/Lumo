// A language client for tests: it runs bin/lumo-lsp, sends messages and waits for the ones it expects.
import { Framer, frame } from "#lsp/framer.ts";
import { mkdtemp, rm } from "node:fs/promises";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Message } from "#lsp/rpc.ts";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const server = decodeURIComponent(new URL("../bin/lumo-lsp", import.meta.url).pathname);
// How long a test waits for a message before it fails.
const patience = 20_000;

interface Waiting { readonly wanted: (message: Readonly<Message>) => boolean; readonly found: (message: Readonly<Message>) => void }
interface Session {
  // The server's exit code, once it has exited.
  readonly exited: () => Promise<unknown>;
  readonly notify: (method: string, params?: unknown) => void;
  readonly request: (method: string, params?: unknown) => Promise<unknown>;
  readonly exchange: (method: string, params?: unknown) => Promise<Message>;
  readonly next: (wanted: (message: Readonly<Message>) => boolean) => Promise<Message>;
}

class Client implements Session {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly seen: Message[] = [];
  private readonly waiting: Waiting[] = [];
  private nextId = 1;
  private readonly exit: Promise<unknown>;

  // The server keeps its cache in cache, not in the machine's.
  public constructor(cache: string) {
    this.child = spawn(server, [], { stdio: "pipe", env: { ...process.env, LUMO_CACHE: cache } });
    const framer = new Framer();
    this.child.stdout.setEncoding("latin1");
    this.child.stdout.on("data", (chunk: string) => { for (const message of framer.push(chunk)) { this.received(message); } });
    this.exit = this.exitCode();
  }

  public readonly exited = async (): Promise<unknown> => {
    const code = await this.exit;
    return code;
  };

  // Stops the server however it is doing, as a test that failed midway must.
  public readonly kill = (): void => { this.child.kill(); };

  public readonly notify = (method: string, params?: unknown): void => { this.child.stdin.write(frame({ jsonrpc: "2.0", method, params })); };

  public readonly request = async (method: string, params?: unknown): Promise<unknown> => {
    const response = await this.exchange(method, params);
    return response.result;
  };

  // The response to a request, a result or an error.
  public readonly exchange = async (method: string, params?: unknown): Promise<Message> => {
    const id = this.nextId;
    this.nextId += 1;
    this.child.stdin.write(frame({ jsonrpc: "2.0", id, method, params }));
    const response = await this.next((message) => message.id === id);
    return response;
  };

  // The first message, seen already or still to come, that wanted accepts; it is taken, so the next wait sees later ones.
  public readonly next = async (wanted: (message: Readonly<Message>) => boolean): Promise<Message> => {
    const index = this.seen.findIndex((message) => wanted(message));
    const found = index === -1 ? await this.wait(wanted) : this.seen.splice(index, 1)[0];
    return found;
  };

  private async exitCode(): Promise<unknown> {
    const args: unknown = await once(this.child, "exit");
    return Array.isArray(args) ? args.at(0) : undefined;
  }

  private async wait(wanted: (message: Readonly<Message>) => boolean): Promise<Message> {
    const { promise, resolve, reject } = Promise.withResolvers<Message>();
    const timer = setTimeout(() => { reject(new Error("no message came")); }, patience);
    this.waiting.push({ wanted, found: (message) => { clearTimeout(timer); resolve(message); } });
    const message = await promise;
    return message;
  }

  private received(message: Readonly<Message>): void {
    const index = this.waiting.findIndex((waiting) => waiting.wanted(message));
    if (index === -1) { this.seen.push(message); } else { this.waiting.splice(index, 1)[0]?.found(message); }
  }
}

// Runs body with a client whose server has opened text as uri, and stops the server after, whether body passed or not.
const withServer = async (opened: Readonly<{ uri: string; text: string }>, body: (session: Readonly<Session>) => Promise<void>): Promise<void> => {
  const cache = await mkdtemp(path.join(os.tmpdir(), "lumo-lsp-cache-"));
  const client = new Client(cache);
  try {
    await client.request("initialize", { capabilities: {} });
    client.notify("initialized", {});
    client.notify("textDocument/didOpen", { textDocument: { uri: opened.uri, languageId: "lumo", version: 1, text: opened.text } });
    await body(client);
  } finally {
    client.kill();
    await client.exited();
    await rm(cache, { recursive: true, force: true });
  }
};

export { withServer };
export type { Session };

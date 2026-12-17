// JSON-RPC 2.0 messages over a stream, framed as LSP frames them (tooling.typ, lumo-lsp).
import { Framer, frame } from "#lsp/framer.ts";
import type { Readable, Writable } from "node:stream";

// Anything JSON.stringify writes as JSON: results, params and errors.
type Json = unknown;
interface Message { readonly jsonrpc: "2.0"; readonly id?: number | string; readonly method?: string; readonly params?: Json; readonly result?: Json; readonly error?: Json }

// What the server sends: responses, errors and notifications.
interface Outbox {
  readonly respond: (id: number | string, result: Json) => void;
  readonly fail: (id: number | string, error: Readonly<{ code: number; message: string }>) => void;
  readonly notify: (method: string, params: Json) => void;
}

// Writes messages to an output stream.
class Connection implements Outbox {
  private readonly output: Readonly<Pick<Writable, "write">>;

  public constructor(output: Readonly<Pick<Writable, "write">>) {
    this.output = output;
  }

  // Hands each message read from input to handle.
  public static listen(input: Readonly<Pick<Readable, "on" | "setEncoding">>, handle: (message: Readonly<Message>) => void): void {
    const framer = new Framer();
    input.setEncoding("latin1");
    input.on("data", (chunk: string) => {
      for (const message of framer.push(chunk)) { handle(message); }
    });
  }

  public send(message: Readonly<Message>): void { this.output.write(frame(message)); }

  public readonly respond = (id: number | string, result: Json): void => { this.send({ jsonrpc: "2.0", id, result }); };

  public readonly fail = (id: number | string, error: Readonly<{ code: number; message: string }>): void => { this.send({ jsonrpc: "2.0", id, error }); };

  public readonly notify = (method: string, params: Json): void => { this.send({ jsonrpc: "2.0", method, params }); };
}

export { Connection };
export type { Json, Message, Outbox };

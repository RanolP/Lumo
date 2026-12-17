// Splits a byte stream into JSON-RPC messages framed by `Content-Length` headers, as LSP frames them (tooling.typ,
// Lumo-lsp). A message whose body is not JSON is dropped.
import { Buffer } from "node:buffer";
import type { Message } from "#lsp/rpc.ts";

const separator = "\r\n\r\n";
const lengthHeader = /content-length:\s*(?<length>\d+)/iu;

const isMessage = (value: unknown): value is Message => typeof value === "object" && value !== null && "jsonrpc" in value;

const parse = (body: string): readonly Message[] => {
  try {
    const parsed: unknown = JSON.parse(body);
    return isMessage(parsed) ? [parsed] : [];
  } catch {
    return [];
  }
};

class Framer {
  private buffered = Buffer.alloc(0);

  // The messages the bytes so far complete. The stream is read as latin1, one character a byte, so the bytes come back whole.
  public push(chunk: string): readonly Message[] {
    this.buffered = Buffer.concat([this.buffered, Buffer.from(chunk, "latin1")]);
    const messages: Message[] = [];
    for (let next = this.next(); next !== undefined; next = this.next()) { messages.push(...next); }
    return messages;
  }

  // The next whole message, as one or none, or undefined when its bytes have not all come.
  private next(): readonly Message[] | undefined {
    const end = this.buffered.indexOf(separator);
    if (end === -1) { return undefined; }
    const length = Number(lengthHeader.exec(this.buffered.subarray(0, end).toString("ascii"))?.groups?.length ?? Number.NaN);
    const start = end + separator.length;
    // A header without a length cannot be framed; its message is skipped.
    const stop = Number.isNaN(length) ? start : start + length;
    if (this.buffered.length < stop) { return undefined; }
    const body = this.take(start, stop);
    return Number.isNaN(length) ? [] : parse(body);
  }

  // The text of the bytes from start to stop, after which the buffer goes on.
  private take(start: number, stop: number): string {
    const body = this.buffered.subarray(start, stop).toString("utf8");
    this.buffered = this.buffered.subarray(stop);
    return body;
  }
}

const frame = (message: Readonly<Message>): string => {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body, "utf8")}${separator}${body}`;
};

export { Framer, frame };

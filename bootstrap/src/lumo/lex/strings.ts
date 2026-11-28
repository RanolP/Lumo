import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { SourceReader } from "#src/lumo/lex/source-reader.ts";
import type { Token } from "#src/lumo/lex/tokens.ts";

type ScanInterpolation = (reader: SourceReader) => Token[];

const singleLine = (reader: SourceReader): void => {
  if (reader.peek() === "" || reader.peek() === "\n" || reader.peek() === "\r") {
    throw new LumoSyntaxError(reader.loc(), "unterminated single-line string");
  }
};

const consume = (reader: SourceReader, text: string): string => Array.from(text, () => reader.take()).join("");

const opening = (reader: SourceReader): { readonly prefix: string; readonly hashes: string; readonly text: string } => {
  let prefix = "";
  while (/[A-Za-z0-9_$]/u.test(reader.peek())) {prefix += reader.take();}
  let hashes = "";
  while (reader.peek() === "#") {hashes += reader.take();}
  if (reader.peek() !== '"') {throw new LumoSyntaxError(reader.loc(), "expected a string opening quote");}
  return { prefix, hashes, text: prefix + hashes + reader.take() };
};

const fragment = (reader: SourceReader, hashes: string): { readonly raw: string; readonly value: string | undefined } => {
  const character = reader.take();
  if (hashes !== "" || character !== "\\") {return { raw: character, value: character };}
  const specified = reader.startsWith("#(");
  singleLine(reader);
  const escaped = reader.take();
  return { raw: character + escaped, value: specified ? escaped : undefined };
};

const captureInterpolation = (reader: SourceReader, interpolate: ScanInterpolation): { readonly text: string; readonly tokens: readonly Token[] } => {
  let text = "";
  const tokens = interpolate({
    ...reader,
    take: (): string => {
      singleLine(reader);
      const character = reader.take();
      text += character;
      return character;
    },
  });
  return { text: text.slice(0, -1), tokens };
};

const scanParts = (reader: SourceReader, hashes: string, interpolate: ScanInterpolation): readonly StringPart[] => {
  const parts: StringPart[] = [];
  const append = (piece: StringPart): void => {
    const last = parts.at(-1);
    if (last?.kind === "literal" && piece.kind === "literal") {
      parts[parts.length - 1] = { ...last, raw: last.raw + piece.raw, value: last.value === undefined || piece.value === undefined ? undefined : last.value + piece.value };
    } else {parts.push(piece);}
  };
  while (!reader.startsWith(`"${hashes}`)) {
    singleLine(reader);
    const loc = reader.loc();
    if (reader.startsWith(`${hashes}#(`)) {
      consume(reader, `${hashes}#(`);
      parts.push({ kind: "interpolation", ...captureInterpolation(reader, interpolate), loc });
    } else {
      append({ kind: "literal", loc, ...fragment(reader, hashes) });
    }
  }
  return parts;
};

export type StringPart =
  | { readonly kind: "literal"; readonly raw: string; readonly value: string | undefined; readonly loc: Loc }
  | { readonly kind: "interpolation"; readonly text: string; readonly tokens: readonly Token[]; readonly loc: Loc };

export interface StringLiteral {
  readonly kind: "string";
  readonly prefix: string;
  readonly hashes: string;
  readonly text: string;
  readonly parts: readonly StringPart[];
  readonly loc: Loc;
}

export const scanString = (reader: SourceReader, interpolate: ScanInterpolation): StringLiteral => {
  const loc = reader.loc();
  const start = opening(reader);
  const parts = scanParts(reader, start.hashes, interpolate);
  const content = parts.map((part) => part.kind === "literal" ? part.raw : `${start.hashes}#(${part.text})`).join("");
  const text = start.text + content + consume(reader, `"${start.hashes}`);
  return { kind: "string", prefix: start.prefix, hashes: start.hashes, text, parts, loc };
};

import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { SourceReader } from "#src/lumo/lex/source-reader.ts";
import type { Token } from "#src/lumo/lex/tokens.ts";
import { createSourceReader } from "#src/lumo/lex/source-reader.ts";
import { scanNumber } from "#src/lumo/lex/numbers.ts";
import { scanString } from "#src/lumo/lex/strings.ts";

type ScanInterpolation = Parameters<typeof scanString>[1];

const consume = (reader: SourceReader, text: string): string => Array.from({ length: text.length }, () => reader.take()).join("");

const blockComment = (reader: SourceReader): void => {
  const loc = reader.loc();
  consume(reader, "/*");
  let depth = 1;
  while (depth > 0) {
    if (reader.peek() === "") {throw new LumoSyntaxError(loc, "unterminated block comment");}
    if (reader.startsWith("/*") || reader.startsWith("*/")) {
      depth += reader.startsWith("/*") ? 1 : -1;
      reader.take();
    }
    reader.take();
  }
};

const skipTrivia = (reader: SourceReader): boolean => {
  if (/\p{Pattern_White_Space}/u.test(reader.peek())) {
    reader.take();
  } else if (reader.startsWith("//")) {
    while (reader.peek() !== "" && reader.peek() !== "\n") {reader.take();}
  } else if (reader.startsWith("/*")) {
    blockComment(reader);
  } else {return false;}
  return true;
};

const wordToken = (text: string, loc: Loc): Token => {
  if (text === "_") {return { kind: "wildcard", text, loc };}
  if (text === "type" || text === "fn" || text === "enum" || text === "struct" || text === "cap" || text === "impl" || text === "ext" || text === "let" || text === "mut" || text === "match" || text === "import" || text === "box" || text === "as" || text === "priv" || text === "with" || text === "abort") {
    return { kind: "keyword", text, loc };
  }
  return { kind: "identifier", text, loc };
};

const isIdentifier = (text: string): boolean => {
  const normalized = text.normalize("NFC");
  if (!/^[\p{XID_Start}_$][\p{XID_Continue}$]*$/u.test(normalized)) {return false;}
  return wordToken(normalized, { line: 1, column: 1 }).kind === "identifier";
};

const identifierToken = (reader: SourceReader, interpolate: ScanInterpolation): Token => {
  const loc = reader.loc();
  let spelling = "";
  do {spelling += consume(reader, reader.peek());} while (/[\p{XID_Continue}$]/u.test(reader.peek()));
  const word = wordToken(spelling.normalize("NFC"), loc);
  if (word.kind === "identifier" && (reader.peek() === '"' || (reader.peek() === "#" && !reader.startsWith("#{")))) {
    const literal = scanString(reader, interpolate, word.text);
    return { ...literal, prefix: word.text, text: spelling + literal.text, loc };
  }
  return word;
};

const punctuationToken = (reader: SourceReader): Token => {
  const loc = reader.loc();
  const text = (["#[", "#{", "=>", "->", "==", "!=", "<=", ">=", "..", "(", ")", "[", "]", "{", "}", ",", ";", ":", "=", "<", ">", "+", "-", "*", "/", "%", ".", "!"] satisfies Extract<Token, { readonly kind: "punctuation" }>["text"][]).find((candidate) => reader.startsWith(candidate));
  if (text === undefined) {throw new LumoSyntaxError(loc, `unexpected character ${reader.peek()}`);}
  consume(reader, text);
  return { kind: "punctuation", text, loc };
};

const nextToken = (reader: SourceReader, interpolate: ScanInterpolation): Token => {
  if (/[0-9]/u.test(reader.peek())) {return scanNumber(reader);}
  // `#[` opens an attribute and `#{` an element literal; a raw string's `#`s are always followed by more `#`s or a quote.
  if (reader.startsWith("#[") || reader.startsWith("#{")) {return punctuationToken(reader);}
  if (reader.peek() === '"' || reader.peek() === "#") {return scanString(reader, interpolate);}
  if (/[\p{XID_Start}_$]/u.test(reader.peek())) {return identifierToken(reader, interpolate);}
  return punctuationToken(reader);
};

const tokenLoop = (reader: SourceReader, interpolate: ScanInterpolation, finished: (token: Token) => boolean = () => false): Token[] => {
  const tokens: Token[] = [];
  while (reader.peek() !== "") {
    if (!skipTrivia(reader)) {
      const token = tokens.at(-1)?.text === "." && /[0-9]/u.test(reader.peek()) ? ((): Token => {
        const loc = reader.loc();
        let text = "";
        while (/[0-9]/u.test(reader.peek())) { text += reader.take(); }
        if (/[\p{XID_Continue}$]/u.test(reader.peek())) { throw new LumoSyntaxError(reader.loc(), "tuple position requires an unsuffixed decimal integer without separators"); }
        return { kind: "position", text, loc } satisfies Token;
      })() : nextToken(reader, interpolate);
      if (finished(token)) {return tokens;}
      tokens.push(token);
    }
  }
  return tokens;
};

export const scanInterpolation: ScanInterpolation = (reader) => {
  let depth = 1;
  const tokens = tokenLoop(reader, scanInterpolation, (token) => {
    if (token.kind === "punctuation") {
      depth += token.text === "(" ? 1 : -(token.text === ")" ? 1 : 0);
    }
    return depth === 0;
  });
  if (depth !== 0) {throw new LumoSyntaxError(reader.loc(), "unterminated single-line string");}
  return tokens;
};

export const lex = (source: string): Token[] => tokenLoop(createSourceReader(source), scanInterpolation);

export { isIdentifier };

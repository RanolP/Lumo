import type { Loc } from "#src/syntax.ts";
import { LtirSyntaxError } from "#src/parse/syntax-error.ts";

interface Token {
  readonly kind: "identifier" | "valueIdentifier" | "tag" | "symbol" | "eof";
  readonly text: string;
  readonly loc: Loc;
}

// The tokens of a source, with the end-of-input token kept apart so reading past the last token always lands on it.
interface LexedSource {
  readonly tokens: readonly Token[];
  readonly eof: Token;
}

// Walks the source text, keeping the line and column of the next character.
interface SourceReader {
  readonly atEnd: () => boolean;
  readonly peek: (ahead: number) => string;
  readonly startsWith: (text: string) => boolean;
  readonly distanceTo: (text: string) => number;
  readonly advance: () => string;
  readonly advanceBy: (count: number) => string;
  readonly advanceWhile: (accepts: (character: string) => boolean) => string;
  readonly loc: () => Loc;
}

const compoundSymbols: readonly string[] = [":=", "=>", "->"];
const singleSymbols = "()[]{},.:|=*!";
const isSpace = (character: string): boolean => /\s/u.test(character);
const isWordCharacter = (character: string): boolean => /[A-Za-z_0-9]/u.test(character);
const isDigit = (character: string): boolean => /[0-9]/u.test(character);
const isBacktick = (character: string): boolean => character === "`";

const createReader = (source: string): SourceReader => {
  let offset = 0;
  let line = 1;
  let column = 1;
  const advance = (): string => {
    const character = source.charAt(offset);
    offset += 1;
    if (character === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return character;
  };
  const advanceBy = (count: number): string => Array.from({ length: count }, advance).join("");
  const advanceWhile = (accepts: (character: string) => boolean): string => {
    let text = "";
    while (accepts(source.charAt(offset))) {text += advance();}
    return text;
  };
  return {
    atEnd: () => offset >= source.length,
    peek: (ahead) => source.charAt(offset + ahead),
    startsWith: (text) => source.startsWith(text, offset),
    distanceTo: (text): number => {
      const end = source.indexOf(text, offset);
      return end === -1 ? -1 : end - offset;
    },
    advance,
    advanceBy,
    advanceWhile,
    loc: () => ({ line, column }),
  };
};

// A tag is wrapped in a run of backticks and ends at the next run of the same width, so it can hold shorter runs.
// Inside a delimiter of two or more, one space at each end is padding when both ends have one.
const scanTag = (reader: SourceReader, start: Loc): Token => {
  const delimiter = reader.advanceWhile(isBacktick);
  const length = reader.distanceTo(delimiter);
  if (length === -1) {throw new LtirSyntaxError(start, "unterminated tag");}
  const text = reader.advanceBy(length);
  reader.advanceBy(delimiter.length);
  const padded = delimiter.length > 1 && /^ .* $/su.test(text);
  return { kind: "tag", text: padded ? text.slice(1, -1) : text, loc: start };
};

const scanSymbol = (reader: SourceReader, start: Loc): Token => {
  const compound = compoundSymbols.find((candidate) => reader.startsWith(candidate));
  if (compound !== undefined) {return { kind: "symbol", text: reader.advanceBy(compound.length), loc: start };}
  const character = reader.peek(0);
  if (singleSymbols.includes(character)) {return { kind: "symbol", text: reader.advance(), loc: start };}
  throw new LtirSyntaxError(start, `unexpected character ${JSON.stringify(character)}`);
};

const scanToken = (reader: SourceReader): Token => {
  const start = reader.loc();
  const character = reader.peek(0);
  if (isBacktick(character)) {return scanTag(reader, start);}
  if (isWordCharacter(character)) {return { kind: "identifier", text: reader.advanceWhile(isWordCharacter), loc: start };}
  if (character === "%" && isDigit(reader.peek(1))) {return { kind: "valueIdentifier", text: reader.advance() + reader.advanceWhile(isDigit), loc: start };}
  return scanSymbol(reader, start);
};

const lex = (source: string): LexedSource => {
  const reader = createReader(source);
  const tokens: Token[] = [];
  reader.advanceWhile(isSpace);
  while (!reader.atEnd()) {
    tokens.push(scanToken(reader));
    reader.advanceWhile(isSpace);
  }
  return { tokens, eof: { kind: "eof", text: "<eof>", loc: reader.loc() } };
};

export { lex, type Token };

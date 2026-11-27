import { LtirSyntaxError } from "#src/parse/syntax-error.ts";
import type { Token } from "#src/parse/lexer.ts";
import { lex } from "#src/parse/lexer.ts";

// The parser's position in the token stream; reading past the last token keeps returning the end-of-input token.
interface TokenStream {
  readonly lmir: boolean;
  readonly current: () => Token;
  readonly lookahead: (distance: number) => Token;
  // The text a keyword or symbol match sees: a tag never matches one, even when it is spelled like a keyword.
  readonly keyword: () => string;
  readonly at: (text: string) => boolean;
  readonly take: (text?: string) => Token;
  readonly error: (message: string) => LtirSyntaxError;
}

interface Cursor extends TokenStream {
  readonly identifier: () => Token;
  readonly valueIdentifier: () => Token;
  readonly tag: () => Token;
  // `open item, item, close`; the list may be empty and may end with a comma.
  readonly delimited: <Item>(open: string, close: string, item: () => Item) => readonly Item[];
  // `item separator item ...`, at least one item.
  readonly separated: <Item>(separator: string, item: () => Item) => readonly Item[];
}

// A tag matches as the empty text, which no keyword or symbol is.
const matchText = (token: Token): string => token.kind === "tag" ? "" : token.text;

const createStream = (source: string, lmir: boolean): TokenStream => {
  const { tokens, eof } = lex(source);
  let index = 0;
  const lookahead = (distance: number): Token => index + distance < tokens.length ? tokens[index + distance] : eof;
  const error = (message: string): LtirSyntaxError => new LtirSyntaxError(lookahead(0).loc, message);
  const take = (text?: string): Token => {
    const token = lookahead(0);
    if (text !== undefined && matchText(token) !== text) {throw error(`expected '${text}', found '${token.text}'`);}
    if (token.kind === "eof") {throw error("unexpected end of input");}
    index += 1;
    return token;
  };
  return { lmir, current: () => lookahead(0), lookahead, keyword: () => matchText(lookahead(0)), at: (text) => matchText(lookahead(0)) === text, take, error };
};

const requireKind = (stream: TokenStream, kinds: readonly Token["kind"][], expected: string): Token => {
  const token = stream.current();
  if (!kinds.includes(token.kind)) {throw stream.error(`expected ${expected}, found '${token.text}'`);}
  return token;
};

const takeKind = (stream: TokenStream, kinds: readonly Token["kind"][], expected: string): Token => {
  requireKind(stream, kinds, expected);
  return stream.take();
};

const takeValueIdentifier = (stream: TokenStream): Token => {
  const token = requireKind(stream, ["identifier", "valueIdentifier"], "a value name");
  if (stream.lmir && token.kind === "valueIdentifier") {throw stream.error("names beginning with '%' are reserved for LMIR lowering");}
  return stream.take();
};

// An opening and closing token pair such as `(` and `)`.
type Brackets = readonly [open: string, close: string];

const takeDelimited = <Item>(stream: TokenStream, [open, close]: Brackets, item: () => Item): readonly Item[] => {
  stream.take(open);
  const items: Item[] = [];
  while (!stream.at(close)) {
    items.push(item());
    if (!stream.at(",")) {break;}
    stream.take(",");
  }
  stream.take(close);
  return items;
};

const takeSeparated = <Item>(stream: TokenStream, separator: string, item: () => Item): readonly Item[] => {
  const items = [item()];
  while (stream.at(separator)) {
    stream.take(separator);
    items.push(item());
  }
  return items;
};

const createCursor = (source: string, lmir: boolean): Cursor => {
  const stream = createStream(source, lmir);
  return {
    ...stream,
    identifier: () => takeKind(stream, ["identifier"], "a name"),
    valueIdentifier: () => takeValueIdentifier(stream),
    tag: () => takeKind(stream, ["tag"], "a tag"),
    delimited: (open, close, item) => takeDelimited(stream, [open, close], item),
    separated: (separator, item) => takeSeparated(stream, separator, item),
  };
};

export { createCursor, type Cursor };

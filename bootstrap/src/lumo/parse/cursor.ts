import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Token } from "#src/lumo/lex/tokens.ts";

const takeList = <Item>(end: string, item: () => Item, cursor: Pick<Cursor, "eat" | "expect" | "at">): readonly Item[] => {
  const items: Item[] = [];
  if (cursor.eat(end)) { return items; }
  do { items.push(item()); } while (cursor.eat(",") && !cursor.at(end));
  cursor.expect(end);
  return items;
};

export interface Cursor {
  readonly peek: (ahead?: number) => Token | undefined;
  readonly loc: () => Loc;
  readonly fail: (message: string) => never;
  readonly at: (text: string) => boolean;
  readonly take: () => Token;
  readonly eat: (text: string) => boolean;
  readonly expect: (text: string) => Token;
  readonly identifier: () => Extract<Token, { readonly kind: "identifier" }>;
  readonly list: <Item>(end: string, item: () => Item) => readonly Item[];
}

export const createCursor = (tokens: readonly Token[], eof: Loc): Cursor => {
  let offset = 0;
  const peek = (ahead = 0): Token | undefined => tokens[offset + ahead];
  const loc = (): Loc => peek()?.loc ?? eof;
  const fail = (message: string): never => { throw new LumoSyntaxError(loc(), message); };
  const at = (text: string): boolean => {
    const token = peek();
    return token !== undefined && (token.kind === "punctuation" || token.kind === "keyword" || token.kind === "wildcard") && token.text === text;
  };
  const take = (): Token => {
    const token = peek();
    if (token === undefined) { return fail("unexpected end of input"); }
    offset += 1;
    return token;
  };
  const eat = (text: string): boolean => {
    if (!at(text)) { return false; }
    take();
    return true;
  };
  const expect = (text: string): Token => {
    if (!at(text)) { return fail(`expected '${text}'`); }
    return take();
  };
  const identifier = (): Extract<Token, { readonly kind: "identifier" }> => {
    const token = peek();
    if (token?.kind !== "identifier") { return fail("expected an identifier"); }
    take();
    return token;
  };
  return { peek, loc, fail, at, take, eat, expect, identifier, list: (end, item) => takeList(end, item, { eat, expect, at }) };
};


import type { Loc } from "#src/lumo/syntax-error.ts";

export interface SourceReader {
  readonly peek: () => string;
  readonly startsWith: (text: string) => boolean;
  readonly take: () => string;
  readonly loc: () => Loc;
}

export const createSourceReader = (source: string): SourceReader => {
  let offset = 0;
  let line = 1;
  let column = 1;
  return {
    peek: (): string => {
      const code = source.codePointAt(offset);
      return code === undefined ? "" : String.fromCodePoint(code);
    },
    startsWith: (text) => source.startsWith(text, offset),
    take: (): string => {
      const character = source.charAt(offset);
      if (character !== "") {
        offset += 1;
        if (character === "\n") {
          line += 1;
          column = 1;
        } else {column += 1;}
      }
      return character;
    },
    loc: () => ({ line, column }),
  };
};

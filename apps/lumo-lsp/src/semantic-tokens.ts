// LSP semantic tokens from lumo-ide's highlighted spans.
import { spans, tokenModifiers, tokenTypes } from "lumo-ide/src/highlight.ts";
import type { Span } from "lumo-ide/src/highlight.ts";
import type { Syntax } from "lumo-ide/src/syntax.ts";

// The LSP encoding: five numbers a span, its line and start relative to the span before it (LSP, semantic tokens).
const encode = (found: readonly Span[]): readonly number[] => {
  let [line, character] = [0, 0];
  return found.flatMap((span) => {
    const deltaLine = span.line - line;
    const deltaCharacter = deltaLine === 0 ? span.character - character : span.character;
    [line, character] = [span.line, span.character];
    return [deltaLine, deltaCharacter, span.length, tokenTypes.indexOf(span.kind.type), span.kind.declaration === true ? 1 : 0];
  });
};

const semanticTokens = (syntax: Readonly<Syntax>): readonly number[] => encode(spans(syntax));

const legend = { tokenTypes: [...tokenTypes], tokenModifiers: [...tokenModifiers] };

export { legend, semanticTokens };

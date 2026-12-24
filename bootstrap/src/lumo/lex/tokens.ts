import type { Loc } from "#src/lumo/syntax-error.ts";
import type { NumberLiteral } from "#src/lumo/lex/numbers.ts";
import type { StringLiteral } from "#src/lumo/lex/strings.ts";

export type Token =
  | { readonly kind: "position"; readonly text: string; readonly loc: Loc }
  | { readonly kind: "identifier"; readonly text: string; readonly loc: Loc }
  | { readonly kind: "keyword"; readonly text: "fn" | "enum" | "struct" | "cap" | "impl" | "ext" | "type" | "let" | "mut" | "match" | "import" | "box" | "as" | "priv" | "with" | "abort" | "if" | "else"; readonly loc: Loc }
  | { readonly kind: "wildcard"; readonly text: "_"; readonly loc: Loc }
  | { readonly kind: "punctuation"; readonly text: "(" | ")" | "[" | "]" | "{" | "}" | "," | ";" | ":" | "=" | "=>" | "->" | "==" | "!=" | "<=" | ">=" | "<" | ">" | "+" | "-" | "*" | "/" | "%" | "." | ".." | "!" | "&&" | "||" | "#[" | "#{"; readonly loc: Loc }
  | NumberLiteral
  | StringLiteral;

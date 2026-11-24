import type { Type, TypeParameter } from "#src/syntax.ts";

export interface Alias {
  parameters: readonly TypeParameter[];
  body: Type;
}

import type { Expression as SourceExpression } from "#src/lumo/syntax.ts";
import { fail } from "#src/lumo/typing/types.ts";

// The text of a string without a prefix or interpolation, which is a String; prefixes (UDLs) and interpolation come later.
export const stringValue = (source: Extract<SourceExpression, { readonly kind: "string" }>): string => source.prefix === ""
  ? source.parts.map((part) => part.kind === "literal" ? part.value : fail(part.loc, "string interpolation is not yet supported in elaboration")).join("")
  : fail(source.loc, `string prefix ${source.prefix} is not yet supported in elaboration`);

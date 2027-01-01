import { CompileError } from "#src/compile-error.ts";
import type { Declared } from "#src/lipir/types.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { alternatives } from "#src/lipir/subtype.ts";
import { typeText } from "#src/lipir/type-text.ts";

// Both targets use the whole tag or the first field of a record to tell alternatives apart.
const sumTag = (item: Type): string | undefined => {
  if (item.kind === "tag") {return item.value;}
  const first = item.kind === "record" ? item.items.at(0) : undefined;
  return first?.kind === "tag" ? first.value : undefined;
};

type Sum = { readonly kind: "tags" } | { readonly kind: "variants"; readonly cases: readonly { readonly type: Type; readonly tag: string | undefined }[] };

const sumRepresentation = (declared: Readonly<Declared>, source: Type, target: "C" | "JS"): Sum => {
  const cases = alternatives(declared, source);
  if (cases.every((item) => item.kind === "tag")) {return { kind: "tags" };}
  const tags = cases.map((item) => sumTag(item));
  if (tags.includes(undefined) || new Set(tags).size !== tags.length) {throw new CompileError(`${target} representation of ${typeText(source)} is undecided`);}
  return { kind: "variants", cases: cases.map((type, index) => ({ type, tag: tags[index] })) };
};

export { sumRepresentation, sumTag };

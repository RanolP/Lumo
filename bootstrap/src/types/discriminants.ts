import type { Place, Type } from "#src/syntax.ts";
import { discriminantFits, tagDiscriminant } from "#src/types/integers.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { fail } from "#src/diagnostic.ts";
import { normalize } from "#src/types/normalize.ts";
import { partAt } from "#src/syntax.ts";

// The cases a union holds, through aliases and nested unions.
const unionCases = (aliases: Aliases, type: Type, place: Place): readonly (readonly [Type, Place])[] => {
  const expanded = type.kind === "name" && aliases.has(type.name) ? normalize(aliases, type) : type;
  const at = expanded === type ? place : { loc: place.loc };
  return expanded.kind === "union" ? expanded.items.flatMap((item, index) => unionCases(aliases, item, partAt(at, index))) : [[expanded, at]];
};
const discriminantOf = ([item, { loc }]: readonly [Type, Place]): bigint => {
  const value = item.kind === "tag" ? tagDiscriminant(item.value) : undefined;
  if (value === undefined) {return fail(loc, "a union with a tag that has a discriminant holds only such tags");}
  if (!discriminantFits(value)) {fail(loc, `discriminant ${value} does not fit i32`);}
  return value;
};
// Records a case's discriminant; another tag of the union may not have it too.
const claimDiscriminant = (found: readonly [Type, Place], seen: Readonly<Map<bigint, string>>): void => {
  const [item, { loc }] = found;
  const value = discriminantOf(found);
  const spelling = item.kind === "tag" ? item.value : "";
  const earlier = seen.get(value);
  if (earlier !== undefined && earlier !== spelling) {fail(loc, `tags \`${earlier}\` and \`${spelling}\` have the same discriminant`);}
  seen.set(value, spelling);
};
// A union with a tag that has a discriminant holds only such tags, with distinct values that fit i32, so a target can
// Represent it by those integers alone.
const validateDiscriminants = (type: Extract<Type, { readonly kind: "union" }>, aliases: Aliases, place: Place): void => {
  const cases = unionCases(aliases, type, place);
  if (!cases.some(([item]) => item.kind === "tag" && tagDiscriminant(item.value) !== undefined)) {return;}
  const seen = new Map<bigint, string>();
  for (const item of cases) {claimDiscriminant(item, seen);}
};

export { validateDiscriminants };

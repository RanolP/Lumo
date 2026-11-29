import type { CEmission, CScope, CValue } from "#src/target/c-block.ts";
import { drop, field } from "#src/target/c-values.ts";
import type { Pattern } from "#src/syntax.ts";
import { bind } from "#src/target/c-block.ts";

const patternTag = (pattern: Pattern): string | undefined => {
  if (pattern.kind === "tagPattern") {return pattern.value;}
  if (pattern.kind === "tuplePattern") {const first = pattern.items.at(0); return first?.kind === "tagPattern" ? first.value : undefined;}
  return undefined;
};
const selected = (pattern: Pattern, value: CValue, { scope, out }: Readonly<CEmission>): CValue => {
  if (value.type.kind !== "sum") {return value;}
  const tag = patternTag(pattern);
  const index = value.type.fields.findIndex((member) => member.tag === tag);
  return index === -1 ? value : field(value, index, { scope, out });
};
export const patternCondition = (pattern: Pattern, value: CValue, { scope, out }: Readonly<CEmission>): string => {
  if (pattern.kind === "capturePattern") {return "1";}
  if (value.type.kind === "sum") {
    const tag = patternTag(pattern);
    if (tag === undefined) {throw new Error("C tuple sum pattern requires a tag");}
    return `*(const int *)${value.type.native === undefined ? value.expression : `&(${value.expression})`} == ${scope.program.types.tag(tag)}`;
  }
  if (pattern.kind === "tagPattern") {return `${value.expression} == ${scope.program.types.tag(pattern.value)}`;}
  return pattern.items.map((item, index) => `(${patternCondition(item, field(value, index, { scope, out }), { scope, out })})`).join(" && ") || "1";
};
export const bindPattern = (pattern: Pattern, original: CValue, { scope, out }: Readonly<CEmission>): Readonly<CScope> => {
  if (pattern.kind === "capturePattern") {return pattern.name === "_" ? (drop(original, { scope, out }), scope) : bind(scope, pattern.name, original);}
  const value = selected(pattern, original, { scope, out });
  if (pattern.kind === "tagPattern") {drop(value, { scope, out }); return scope;}
  const current = { scope };
  for (const [index, item] of pattern.items.entries()) {current.scope = bindPattern(item, field(value, index, { scope: current.scope, out }), { scope: current.scope, out });}
  return current.scope;
};

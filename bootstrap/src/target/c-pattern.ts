import type { Binding, CProgram, CScope } from "#src/target/c-block.ts";
import { assigned, bind, tagNumber, writer } from "#src/target/c-block.ts";
import type { Pattern } from "#src/syntax.ts";

const patternCondition = (pattern: Pattern, value: string, program: CProgram): string => {
  if (pattern.kind === "capturePattern") {return "1";}
  if (pattern.kind === "tagPattern") {return `lumo_tag_id(${value}) == ${tagNumber(program, pattern.value)}`;}
  return `lumo_tuple_count(${value}) == ${pattern.items.length}${pattern.items.map((item, index) => ` && (${patternCondition(item, `lumo_tuple_get(${value}, ${index})`, program)})`).join("")}`;
};

// A capture binds the whole value; a tag pattern has already been tested, so the value is released.
const bindLeaf = (pattern: Exclude<Pattern, { readonly kind: "tuplePattern" }>, value: string, scope: CScope): Binding => pattern.kind === "capturePattern"
  ? { fragment: { lines: [], definitions: [] }, scope: bind(scope, pattern.name, value) }
  : { fragment: { lines: [`lumo_drop(${value});`], definitions: [] }, scope };

// A tuple pattern takes ownership of each field, binds it to its item pattern, then releases the emptied tuple.
const bindPattern = (pattern: Pattern, value: string, scope: CScope): Binding => {
  if (pattern.kind !== "tuplePattern") {return bindLeaf(pattern, value, scope);}
  const out = writer();
  let current = scope;
  for (const [index, item] of pattern.items.entries()) {
    const bound = bindPattern(item, out.take(assigned(current, "field", `lumo_tuple_take(${value}, ${index})`)), current);
    out.append(bound.fragment);
    current = bound.scope;
  }
  out.line(`lumo_tuple_finish_take(${value});`);
  return { fragment: out.fragment(), scope: current };
};

export { bindPattern, patternCondition };

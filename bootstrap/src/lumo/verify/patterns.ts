/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// When a pattern matches a value, and what it binds there.
import type { Binding, Pattern } from "#src/lumo/typing/elaborated.ts";
import { all, equal, not, truth } from "#src/lumo/verify/terms.ts";
import type { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import type { Type } from "#src/lumo/typing/types.ts";

type Compound = Extract<Pattern, { readonly kind: "tuple" | "variant" }>;
interface Part { readonly pattern: Pattern; readonly term: Term; readonly type: Type }

const parts = (at: Evaluator, pattern: Compound, { term, type }: Omit<Part, "pattern">): readonly Part[] => {
  const sort = at.sortOf(type);
  if (sort.kind !== "data") { return []; }
  const variant = pattern.kind === "tuple" ? "tuple" : pattern.variant.name;
  return pattern.fields.map((field, index): Part => ({ pattern: field, type: field.type, term: { kind: "field", data: sort.name, variant, field: at.context.sorts.field(sort.name, variant, index), arg: term } }));
};

const variantMatch = (at: Evaluator, pattern: Extract<Pattern, { readonly kind: "variant" }>, whole: Omit<Part, "pattern">): Term => {
  const sort = at.sortOf(whole.type);
  if (sort.kind === "bool") { return pattern.variant.name === "true" ? whole.term : not(whole.term); }
  if (sort.kind !== "data") { throw new Error("internal error: a variant pattern on a value of no enum"); }
  // A struct's one variant is what every value of it is.
  const is: Term = at.context.sorts.variants(sort.name) === 1 ? truth : { kind: "is", data: sort.name, variant: pattern.variant.name, arg: whole.term };
  // oxlint-disable-next-line no-use-before-define -- a pattern holds patterns
  return all([is, ...parts(at, pattern, whole).map((part) => matching(at, part.pattern, part))]);
};

const matching = (at: Evaluator, pattern: Pattern, whole: Omit<Part, "pattern">): Term => {
  switch (pattern.kind) {
    case "wildcard": case "binding": { return truth; }
    case "integer": { return equal(whole.term, { kind: "int", value: pattern.value }); }
    case "tuple": { return all(parts(at, pattern, whole).map((part) => matching(at, part.pattern, part))); }
    case "variant": { return variantMatch(at, pattern, whole); }
    default: { const exhaustive: never = pattern; return exhaustive; }
  }
};

// Whether the compiler made a binding up: a name no identifier holds, or the one a field access takes its field by.
const generated = ({ name }: Binding): boolean => name === "element" || name === "field" || /[#$]/u.test(name);

// The compiler's own names stand for the value itself.
const named = (at: Evaluator, binding: Binding, term: Term): void => {
  if (!generated(binding)) { at.bind(binding, term); return; }
  at.set(binding, term);
  at.ranged(term, binding.type);
};

const destructure = (at: Evaluator, pattern: Pattern, whole: Omit<Part, "pattern">): void => {
  if (pattern.kind === "tuple" || pattern.kind === "variant") {
    for (const part of parts(at, pattern, whole)) {
      at.entered(part.term, part.type);
      destructure(at, part.pattern, part);
    }
    return;
  }
  if (pattern.kind === "binding") { named(at, pattern.binding, whole.term); }
};

export { destructure, matching };

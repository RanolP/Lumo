import { checked, collect } from "#src/typing/elaboration.ts";
import type { Type } from "#src/syntax.ts";
import type { ValueRules } from "#src/typing/elaboration.ts";
import { assertValue } from "#src/typing/assert.ts";
import { assignable } from "#src/types/equivalence.ts";
import { elaborateThunk } from "#src/typing/thunk.ts";
import { fail } from "#src/diagnostic.ts";
import { noDemand } from "#src/effects/demand.ts";
import { normalize } from "#src/types/normalize.ts";
import { substitute } from "#src/types/substitute.ts";

const valueRules: ValueRules = {
  name: (expression) => ({ context }) => {
    const type = context.values.get(expression.name);
    if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
    return { term: { ...expression, type }, demand: noDemand };
  },
  tag: (expression) => ({ hint }, { environment }) => {
    const exact: Type = { kind: "tag", value: expression.value, loc: expression.loc };
    return { term: { ...expression, type: hint !== undefined && assignable(environment.aliases, exact, hint) ? hint : exact }, demand: noDemand };
  },
  tuple: (expression) => ({ context, hint }, checker) => {
    const expected = hint === undefined ? undefined : normalize(checker.environment.aliases, hint);
    const targetItems = expected?.kind === "tuple" ? expected.items : [];
    const items = collect(expression.items.map((item, index) => checker.value(item, { context, hint: targetItems[index] })));
    return { term: { ...expression, items: items.term, type: { kind: "tuple", items: items.term.map(({ type }) => type), loc: expression.loc } }, demand: items.demand };
  },
  thunk: (expression) => (site, checker) => elaborateThunk(expression, site, checker),
  roll: (expression) => ({ context, hint }, checker) => {
    if (hint === undefined) {fail(expression.loc, "roll requires a target type assertion");}
    const target = normalize(checker.environment.aliases, hint);
    if (target.kind !== "mu") {fail(expression.loc, "roll target must be an iso-recursive mu type");}
    const unfolded = substitute(target.body, new Map([[target.name, target]]));
    const value = checker.value(expression.value, { context, hint: unfolded });
    return { term: { ...expression, value: checked(checker.environment, value.term, unfolded), type: hint }, demand: value.demand };
  },
  unroll: (expression) => ({ context }, checker) => {
    const value = checker.value(expression.value, { context, hint: undefined });
    const source = normalize(checker.environment.aliases, value.term.type);
    if (source.kind !== "mu") {fail(expression.loc, "unroll requires an iso-recursive mu value");}
    return { term: { ...expression, value: value.term, type: substitute(source.body, new Map([[source.name, source]])) }, demand: value.demand };
  },
  assertValue,
};

export { valueRules };

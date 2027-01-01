import { checked, collect } from "#src/typing/elaboration.ts";
import { combineDemands, noDemand } from "#src/effects/demand.ts";
import { rollTarget, rolledCell } from "#src/typing/allocation.ts";
import type { Type } from "#src/syntax.ts";
import type { ValueRules } from "#src/typing/elaboration.ts";
import { assertValue } from "#src/typing/assert.ts";
import { assignable } from "#src/types/equivalence.ts";
import { elaborateThunk } from "#src/typing/thunk.ts";
import { fail } from "#src/diagnostic.ts";
import { made } from "#src/syntax.ts";
import { normalize } from "#src/types/normalize.ts";
import { substitute } from "#src/types/substitute.ts";

const valueRules: ValueRules = {
  name: (expression) => ({ context }) => {
    const type = context.values.get(expression.name);
    if (type === undefined) {fail(expression.loc, `unknown value '${expression.name}'`);}
    return { term: { ...expression, type }, demand: noDemand };
  },
  tag: (expression) => ({ hint }, { environment }) => {
    const exact: Type = made({ kind: "tag", value: expression.value });
    return { term: { ...expression, type: hint !== undefined && assignable(environment.aliases, exact, hint) ? hint : exact }, demand: noDemand };
  },
  tuple: (expression) => ({ context, hint }, checker) => {
    const expected = hint === undefined ? undefined : normalize(checker.environment.aliases, hint);
    const targetItems = expected?.kind === "tuple" ? expected.items : [];
    const items = collect(expression.items.map((item, index) => checker.value(item, { context, hint: targetItems[index] })));
    return { term: { ...expression, items: items.term, type: made({ kind: "tuple", items: items.term.map(({ type }) => type) }) }, demand: items.demand };
  },
  thunk: (expression) => (site, checker) => elaborateThunk(expression, site, checker),
  roll: (expression) => ({ context, hint }, checker) => {
    if (hint === undefined) {fail(expression.loc, "roll requires a target type assertion");}
    // Its payload may hold cells built from the same Alloc, so a written type with no capture set unfolds with that Alloc captured.
    const rolled = rollTarget(checker.environment.aliases, hint);
    const target = normalize(checker.environment.aliases, rolled);
    if (target.kind !== "mu") {return fail(expression.loc, "roll target must be an iso-recursive mu type");}
    const unfolded = substitute(target.body, new Map([[target.name, target]]));
    const value = checker.value(expression.value, { context, hint: unfolded });
    const cell = rolledCell(context, { loc: expression.loc, value: value.term, written: hint, rolled });
    return { term: { ...expression, value: checked(checker.environment, value.term, unfolded), type: cell.type, ...cell.allocator === undefined ? {} : { allocator: cell.allocator } }, demand: combineDemands([value.demand, cell.demand]) };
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

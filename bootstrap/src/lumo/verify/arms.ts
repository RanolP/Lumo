/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// Which arm of a match is taken: the first whose pattern matches and whose guard holds, an or-pattern's alternatives each
// Tried in turn with the guard (lumo.typ, match). An alternative is read as an arm of its own, so that what it binds and
// What trying it showed are known only where it is the one taken.
import type { Binding, Expression, MatchArm, Pattern } from "#src/lumo/typing/elaborated.ts";
import { all, any, equal, not, truth } from "#src/lumo/verify/terms.ts";
import { destructure, matching } from "#src/lumo/verify/patterns.ts";
import type { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import type { Type } from "#src/lumo/typing/types.ts";
import { patternBindings } from "#src/lumo/typing/elaborated.ts";
import { suspect } from "#src/lumo/verify/invariants.ts";

type Read = (inside: Evaluator, body: Expression) => void;
// What the arms match, and that no earlier one was taken.
interface Scrutinee { readonly term: Term; readonly type: Type; readonly earlier: readonly Term[] }
// Where an alternative is the one taken, and what it binds there.
interface Alternative { readonly selected: Term; readonly taken: Term; readonly parts: readonly Term[] }

const alternative = (at: Evaluator, pattern: Pattern, { arm, scrutinee, before }: { readonly arm: MatchArm; readonly scrutinee: Scrutinee; readonly before: readonly Term[] }): Alternative => {
  const matched = matching(at, pattern, scrutinee);
  const tried = at.under(...scrutinee.earlier, ...before, matched);
  destructure(tried, pattern, scrutinee);
  const parts = patternBindings(arm.patterns[0]).map((binding) => tried.value({ kind: "reference", binding, loc: arm.loc, type: binding.type, mode: "value" }));
  const guard = arm.guard === undefined ? truth : tried.value(arm.guard);
  return { selected: all([matched, guard, ...before]), taken: all([matched, guard]), parts };
};

// A name the alternatives share is one value: the part the taken alternative binds, and suspect if any part is. One
// Disjunction says which, each binding within the disjunct of the alternative that makes it.
const shared = (inside: Evaluator, bindings: readonly Binding[], alternatives: readonly Alternative[]): void => {
  if (bindings.length === 0) { return; }
  const values = bindings.map((binding) => inside.bind(binding));
  for (const [index, value] of values.entries()) { if (alternatives.some(({ parts }) => suspect(inside, parts[index]))) { inside.context.suspects.add(value); } }
  const equations = (parts: readonly Term[]): readonly Term[] => values.map((value, index) => equal(value, parts[index]));
  inside.assume(any(alternatives.map(({ selected, parts }) => all([selected, ...equations(parts)]))));
};

const alternated = (at: Evaluator, arm: MatchArm, { scrutinee, read }: { readonly scrutinee: Scrutinee; readonly read: Read }): Term => {
  const alternatives: Alternative[] = [];
  for (const pattern of arm.patterns) { alternatives.push(alternative(at, pattern, { arm, scrutinee, before: alternatives.map(({ taken }) => not(taken)) })); }
  const taken = any(alternatives.map((each) => each.taken));
  const inside = at.under(...scrutinee.earlier, taken);
  shared(inside, patternBindings(arm.patterns[0]), alternatives);
  read(inside, arm.body);
  return taken;
};

const single = (at: Evaluator, arm: MatchArm, { scrutinee, read }: { readonly scrutinee: Scrutinee; readonly read: Read }): Term => {
  const [pattern] = arm.patterns;
  const matched = matching(at, pattern, scrutinee);
  const inside = at.under(...scrutinee.earlier, matched);
  destructure(inside, pattern, scrutinee);
  const guard = arm.guard === undefined ? truth : inside.value(arm.guard);
  read(inside.under(guard), arm.body);
  return all([matched, guard]);
};

// Reads each alternative as an arm of its own, after those before it, and says that each was not taken.
const apart = (at: Evaluator, arm: MatchArm, { scrutinee, read }: { readonly scrutinee: Scrutinee; readonly read: Read }): readonly Term[] => {
  const passed: Term[] = [];
  for (const pattern of arm.patterns) {
    const after = { ...scrutinee, earlier: [...scrutinee.earlier, ...passed] };
    passed.push(not(single(at, { ...arm, patterns: [pattern] }, { scrutinee: after, read })));
  }
  return passed;
};

// The most times one body is read for the or-patterns around it, beyond which the alternatives of a nested one share a
// Reading: the work would otherwise grow exponentially as they nest.
const readingLimit = 256;

// Whether each alternative is read as an arm of its own. One that binds no name has nothing to tell apart, and an
// Outermost one is read so however many alternatives it has, which is linear in them.
const readApart = (at: Evaluator, { patterns }: MatchArm): boolean => patternBindings(patterns[0]).length > 0 && (at.readings === 1 || at.readings * patterns.length <= readingLimit);

// Reads each arm where it is taken.
const readArms = (at: Evaluator, { subject, arms }: Extract<Expression, { readonly kind: "match" }>, read: Read): void => {
  const term = at.value(subject);
  const earlier: Term[] = [];
  for (const arm of arms) {
    const scrutinee = { term, type: subject.type, earlier: [...earlier] };
    if (readApart(at, arm)) {
      earlier.push(...apart(at.repeated(arm.patterns.length), arm, { scrutinee, read }));
    } else {
      const way = arm.patterns.length === 1 ? single : alternated;
      earlier.push(not(way(at, arm, { scrutinee, read })));
    }
  }
};

export { readArms };

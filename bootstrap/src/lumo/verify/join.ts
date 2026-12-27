/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// What is known where the arms of a match that gives a value meet (lumo.typ, 아는 사실): one of them was taken, and what
// Its body met and its value hold together. One disjunction says so, so a proof splits once for a match however much its
// Arms know, and meets a match inside an arm only where that arm is the one taken.
import type { Context, Fact, Hull } from "#src/lumo/verify/context.ts";
import { all, any, equal } from "#src/lumo/verify/terms.ts";
import type { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Expression } from "#src/lumo/typing/elaborated.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { readArms } from "#src/lumo/verify/arms.ts";
import { suspect } from "#src/lumo/verify/invariants.ts";

type Match = Extract<Expression, { readonly kind: "match" }>;
// One arm where it is taken: what leads to it, what its body met there, and its value unless it does not return.
interface Arm { readonly path: Term; readonly met: readonly Term[]; readonly value?: Term }

// Facts met below a frame's path, as terms that hold in the frame.
const below = (depth: number, facts: readonly Fact[]): readonly Term[] => facts.map(({ path, term }): Term => {
  const open = path.slice(depth);
  return open.length === 0 ? term : { kind: "implies", left: all(open), right: term };
});

// Reads each arm, taking from the context what its body met, which the join gives back.
const armsOf = (at: Evaluator, expression: Match, result?: Term): readonly Arm[] => {
  const arms: Arm[] = [];
  readArms(at, expression, (inside, body) => {
    const known = at.context.facts.length;
    const value = inside.value(body);
    if (result !== undefined && suspect(inside, value)) { at.context.suspects.add(result); }
    const met = below(inside.path.length, at.context.facts.splice(known));
    arms.push({ path: all(inside.path.slice(at.path.length)), met, ...body.type.kind === "never" ? {} : { value } });
  });
  return arms;
};

const hullOf = (context: Context, value: Term): Hull | undefined => value.kind === "int" ? { low: value.value, high: value.value } : context.hulls.get(value);

// Arms that give constants bound the value whichever is taken, which spares a proof from trying each: values chosen in
// Sequence would otherwise be tried in every combination.
const bounded = (at: Evaluator, result: Term, values: readonly Term[]): void => {
  const hulls = values.map((value) => hullOf(at.context, value)).filter((hull) => hull !== undefined);
  if (hulls.length === 0 || hulls.length !== values.length) { return; }
  let [hull] = hulls;
  for (const { low, high } of hulls) { hull = { low: low < hull.low ? low : hull.low, high: high > hull.high ? high : hull.high }; }
  at.context.hulls.set(result, hull);
  at.assume({ kind: "atMost", left: { kind: "int", value: hull.low }, right: result }, true);
  at.assume({ kind: "atMost", left: result, right: { kind: "int", value: hull.high } }, true);
};

// A match is exhaustive: some arm is taken. That a Bool is true or false needs no saying.
const exhaustive = (at: Evaluator, { subject, arms }: Match, taken: readonly Term[]): void => {
  const trivial = at.sortOf(subject.type).kind === "bool" && arms.every(({ guard }) => guard === undefined);
  if (!trivial && taken.length > 0 && !taken.some((arm) => arm.kind === "bool")) { at.assume({ kind: "or", args: taken }); }
};

// A Bool match is the term of its arms, so that && and || read back as themselves.
const truthOf = (at: Evaluator, expression: Match): Term => {
  const arms = armsOf(at, expression);
  if (arms.every(({ met }) => met.length === 0)) { exhaustive(at, expression, arms.map(({ path }) => path)); }
  else { at.assume(any(arms.map(({ path, met }) => all([path, ...met])))); }
  return any(arms.map(({ path, value }) => all([path, value ?? { kind: "bool", value: false }])));
};

// Another gives a value of its own. An arm that does not return has met that it does not, so it is not the one taken; in a
// Condition, which runs nothing, its value is any.
const valueOf = (at: Evaluator, expression: Match): Term => {
  const result = at.unknown("match", expression.type);
  const arms = armsOf(at, expression, result);
  at.assume(any(arms.map(({ path, met, value }) => all([path, ...met, ...value === undefined ? [] : [equal(result, value)]]))));
  // In a condition an arm that does not return leaves the value unbounded.
  if (!at.spec || arms.every(({ value }) => value !== undefined)) { bounded(at, result, arms.flatMap(({ value }) => value === undefined ? [] : [value])); }
  at.ranged(result, expression.type);
  return result;
};

const joined = (at: Evaluator, expression: Match): Term => {
  const direct = at.sortOf(expression.type).kind === "bool" && expression.arms.every(({ body }) => body.type.kind !== "never");
  return direct ? truthOf(at, expression) : valueOf(at, expression);
};

export { joined };

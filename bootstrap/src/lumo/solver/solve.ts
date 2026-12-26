import type { Problem, Term } from "#src/lumo/solver/syntax.ts";
import { Budget } from "#src/lumo/solver/steps.ts";
import { Datas } from "#src/lumo/solver/datas.ts";
import { Lowering } from "#src/lumo/solver/lower.ts";
import { OutOfStepsError } from "#src/lumo/solver/budget.ts";
import { SortChecker } from "#src/lumo/solver/check.ts";
import { Table } from "#src/lumo/solver/table.ts";
import { canonical } from "#src/lumo/solver/canonical.ts";
import { hasModel } from "#src/lumo/solver/search.ts";

type Answer =
  | { readonly proved: true; readonly steps: number }
  // A counterexample is a candidate: the solver is incomplete, so the goal may still hold.
  | { readonly proved: false; readonly reason: "counterexample" | "step limit"; readonly steps: number };

const defaultStepLimit = 2_000_000;

// The goal holds when the facts and its negation have no model. Facts are taken in a fixed order, so that the order the
// Caller gives them in changes neither the answer nor the steps.
const refute = ({ datas, facts, goal }: Problem, budget: Readonly<Budget>): boolean => {
  const table = new Table(new Datas(datas));
  const lowering = new Lowering(table);
  const ordered = facts.map((fact): readonly [string, Term] => [canonical(fact), fact]).toSorted(([left], [right]) => left < right ? -1 : Number(left > right));
  const formulas = [lowering.formula(goal, false), ...ordered.map(([, fact]) => lowering.formula(fact, true))];
  return !hasModel(table, [...lowering.definitions, ...formulas], budget);
};

/**
 * Does the goal hold in every model of the facts?
 * @param {Problem} problem The data declarations, facts and goal.
 * @param {number} stepLimit How much work to do before giving up.
 * @returns {Answer} Whether it was proved, and if not, why not.
 * @throws {Error} When the problem is ill-sorted.
 */
const solve = (problem: Problem, stepLimit: number = defaultStepLimit): Answer => {
  new SortChecker(new Datas(problem.datas)).check(problem);
  const budget = new Budget(stepLimit);
  try {
    return refute(problem, budget) ? { proved: true, steps: budget.used } : { proved: false, reason: "counterexample", steps: budget.used };
  } catch (error) {
    if (error instanceof OutOfStepsError) { return { proved: false, reason: "step limit", steps: budget.used }; }
    throw error;
  }
};

export { defaultStepLimit, solve };
export type { Answer };

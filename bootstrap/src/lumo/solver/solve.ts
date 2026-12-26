import { Budget } from "#src/lumo/solver/budget.ts";
import { Datas } from "#src/lumo/solver/datas.ts";
import { Lowering } from "#src/lumo/solver/lower.ts";
import { OutOfStepsError } from "#src/lumo/solver/out-of-steps.ts";
import type { Problem } from "#src/lumo/solver/syntax.ts";
import type { Shared } from "#src/lumo/solver/share.ts";
import { SortChecker } from "#src/lumo/solver/check.ts";
import { Table } from "#src/lumo/solver/table.ts";
import { byRelevance } from "#src/lumo/solver/relevance.ts";
import { hasModel } from "#src/lumo/solver/search.ts";
import { share } from "#src/lumo/solver/share.ts";

type Answer =
  | { readonly proved: true; readonly steps: number }
  // A counterexample is a candidate: the solver is incomplete, so the goal may still hold.
  | { readonly proved: false; readonly reason: "counterexample" | "step limit"; readonly steps: number };

// Proposed: contracts like the standard library's take tens to hundreds of steps, and the worst inputs measured reach
// This many within about a second. A step's time grows with the size of the integers, so this is no bound on time.
const defaultStepLimit = 200_000;

// The goal holds when the facts and its negation have no model. Facts are taken in an order of their own, so that the
// Order the caller gives them in changes neither the answer nor the steps.
const refute = (datas: Readonly<Datas>, shared: Shared, budget: Readonly<Budget>): boolean => {
  const table = new Table(datas);
  const lowering = new Lowering(table, shared, budget);
  const formulas = [lowering.formula(shared.goal, false), ...byRelevance(shared.goal, shared.facts).map((fact) => lowering.formula(fact, true))];
  return !hasModel(table, [...formulas, ...lowering.definitions], budget);
};

/**
 * Does the goal hold in every model of the facts?
 * @param {Problem} problem The data declarations, facts and goal.
 * @param {number} stepLimit How much work to do before giving up.
 * @returns {Answer} Whether it was proved, and if not, why not.
 * @throws {Error} When the problem is ill-sorted.
 */
const solve = (problem: Problem, stepLimit: number = defaultStepLimit): Answer => {
  const datas = new Datas(problem.datas);
  const shared = share(problem);
  new SortChecker(datas).check({ ...shared, datas: problem.datas });
  const budget = new Budget(stepLimit);
  try {
    return refute(datas, shared, budget) ? { proved: true, steps: budget.used } : { proved: false, reason: "counterexample", steps: budget.used };
  } catch (error) {
    if (error instanceof OutOfStepsError) { return { proved: false, reason: "step limit", steps: budget.used }; }
    throw error;
  }
};

export { defaultStepLimit, solve };
export type { Answer };

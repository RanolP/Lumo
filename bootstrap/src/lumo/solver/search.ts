import type { Formula, Literal } from "#src/lumo/solver/formula.ts";
import type { Budget } from "#src/lumo/solver/budget.ts";
import type { Split } from "#src/lumo/solver/theory.ts";
import type { Table } from "#src/lumo/solver/table.ts";
import { Theory } from "#src/lumo/solver/theory.ts";

// One branch: the literals assumed, and the disjunctions not yet split on.
interface Branch {
  readonly literals: readonly Literal[];
  readonly open: readonly Formula[];
}

// The literals and disjunctions the formulas assert together, in order. Without recursion, however deep they nest.
const parts = (formulas: readonly Formula[]): readonly Formula[] => {
  const pending = formulas.toReversed();
  const asserted: Formula[] = [];
  for (let formula = pending.pop(); formula !== undefined; formula = pending.pop()) {
    if (formula.kind === "all" || (formula.kind === "any" && formula.of.length === 1)) {
      for (let index = formula.of.length - 1; index >= 0; index -= 1) { pending.push(formula.of[index]); }
    } else {
      asserted.push(formula);
    }
  }
  return asserted;
};

// Undefined when a formula is false outright.
const assume = ({ literals, open }: Branch, formulas: readonly Formula[]): Branch | undefined => {
  const asserted = parts(formulas);
  if (asserted.some((formula) => formula.kind === "any" && formula.of.length === 0)) { return undefined; }
  return {
    literals: [...literals, ...asserted.flatMap((formula) => formula.kind === "all" || formula.kind === "any" ? [] : [formula])],
    // What a split has just exposed is split before what has waited: it is about the same things.
    open: [...asserted.filter((formula) => formula.kind === "any"), ...open],
  };
};

// Where a consistent branch goes next: its alternatives and the branch they extend, or undefined at a model.
const split = (theory: Readonly<Theory>, branch: Branch): readonly [Split, Branch] | undefined => {
  const violated = theory.violated();
  if (violated !== undefined) { return [violated, branch]; }
  const index = branch.open.findIndex((formula) => !theory.holds(formula));
  if (index !== -1) {
    const formula = branch.open[index];
    return [formula.kind === "any" ? formula.of : [formula], { literals: branch.literals, open: branch.open.toSpliced(index, 1) }];
  }
  const refinement = theory.refine();
  return refinement === undefined ? undefined : [refinement, branch];
};

// Checks a branch: it is closed, it is a model, or it splits.
const follow = (table: Readonly<Table>, branch: Branch, budget: Readonly<Budget>): readonly [Split, Branch] | "closed" | "model" => {
  budget.spend(1);
  const theory = new Theory(table, branch.literals, budget);
  return theory.isConsistent() ? split(theory, branch) ?? "model" : "closed";
};

// A branch not yet taken: what it extends and by what. It is built when taken, so that a split with many alternatives
// Costs only as far as it is followed.
type Pending = readonly [Branch, Formula];

// Depth first over the case splits, without recursion, so that no input overflows the stack.
const hasModel = (table: Readonly<Table>, formulas: readonly Formula[], budget: Readonly<Budget>): boolean => {
  const pending: Pending[] = [[{ literals: [], open: [] }, { kind: "all", of: formulas }]];
  for (let taken = pending.pop(); taken !== undefined; taken = pending.pop()) {
    const branch = assume(taken[0], [taken[1]]);
    const next = branch === undefined ? "closed" : follow(table, branch, budget);
    if (next === "model") { return true; }
    if (next !== "closed") {
      for (const alternative of next[0].toReversed()) { pending.push([next[1], alternative]); }
    }
  }
  return false;
};

export { hasModel };

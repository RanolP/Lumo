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

// The literals and disjunctions a formula asserts together.
const parts = (formula: Formula): readonly Formula[] => {
  if (formula.kind === "all") { return formula.of.flatMap((each) => parts(each)); }
  return formula.kind === "any" && formula.of.length === 1 ? parts(formula.of[0]) : [formula];
};

// Undefined when a formula is false outright.
const assume = ({ literals, open }: Branch, formulas: readonly Formula[]): Branch | undefined => {
  const asserted = formulas.flatMap((formula) => parts(formula));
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

// The branches that follow, the first alternative last so that it is taken first.
const children = (theory: Readonly<Theory>, branch: Branch): readonly Branch[] | "model" => {
  const next = split(theory, branch);
  if (next === undefined) { return "model"; }
  const [alternatives, rest] = next;
  return alternatives.toReversed().flatMap((alternative) => assume(rest, [alternative]) ?? []);
};

// Depth first over the case splits, without recursion, so that no input overflows the stack.
const hasModel = (table: Readonly<Table>, formulas: readonly Formula[], budget: Readonly<Budget>): boolean => {
  const branches = [assume({ literals: [], open: [] }, formulas)].flatMap((start) => start ?? []);
  for (let branch = branches.pop(); branch !== undefined; branch = branches.pop()) {
    budget.spend(1);
    const theory = new Theory(table, branch.literals, budget);
    if (theory.isConsistent()) {
      const next = children(theory, branch);
      if (next === "model") { return true; }
      branches.push(...next);
    }
  }
  return false;
};

export { hasModel };

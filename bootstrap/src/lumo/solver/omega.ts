import { add, constant, substitute } from "#src/lumo/solver/linear.ts";
import { assign, boundsOf, coefficientOf, isExact, shadow } from "#src/lumo/solver/bounds.ts";
import { floorDivide, greatest, one, zero } from "#src/lumo/solver/integer.ts";
import type { Bounds } from "#src/lumo/solver/bounds.ts";
import type { Budget } from "#src/lumo/solver/budget.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import { Model } from "#src/lumo/solver/model.ts";
import type { System } from "#src/lumo/solver/simplify.ts";
import { eliminate } from "#src/lumo/solver/equality.ts";
import { simplify } from "#src/lumo/solver/simplify.ts";

// Pugh's Omega test: decides a conjunction of linear equalities and inequalities over the integers, with a solution.

// A smaller system with a solution exactly when the larger one has one, and how to extend its solution to the larger.
interface Reduced {
  readonly system: System;
  readonly restore: (model: Readonly<Model>) => void;
}

// A solution, a smaller system to go on with, or undefined when there is no solution.
type Step = Model | Reduced | undefined;

// Nothing was taken away.
const unchanged = (system: System): Reduced => ({ system, restore: (): void => undefined });

class Omega {
  readonly #budget: Readonly<Budget>;
  // Variables the solver introduces are negative, so they never meet the caller's.
  #fresh = 0;

  public constructor(budget: Readonly<Budget>) {
    this.#budget = budget;
  }

  public solve(system: System): Model | undefined {
    const restores: Reduced["restore"][] = [];
    let step = this.#step(system);
    while (step !== undefined && !(step instanceof Model)) {
      restores.push(step.restore);
      step = this.#step(step.system);
    }
    if (step === undefined) { return undefined; }
    for (const restore of restores.toReversed()) { restore(step); }
    return step;
  }

  #step(system: System): Step {
    this.#budget.spend(system.equalities.length + system.inequalities.length);
    if (system.equalities.length > 0) { return this.#eliminateEquality(system); }
    return system.inequalities.length === 0 ? new Model() : this.#eliminateVariable(system.inequalities);
  }

  #eliminateVariable(inequalities: readonly Linear[]): Step {
    const simplified = simplify(inequalities);
    if (simplified === undefined) { return undefined; }
    if (simplified.equalities.length > 0 || simplified.inequalities.length === 0) { return unchanged(simplified); }
    const bounds = this.#choose(simplified.inequalities);
    return isExact(bounds) ? this.#project(bounds) : this.#inexact(bounds, simplified.inequalities);
  }

  #eliminateEquality({ equalities: [first, ...rest], inequalities }: System): Step {
    this.#fresh -= 1;
    const elimination = eliminate(first, this.#fresh);
    if (elimination === undefined) { return undefined; }
    if (elimination === "trivial") { return unchanged({ equalities: rest, inequalities }); }
    const { name, value, remaining } = elimination;
    const replace = (linear: Linear): Linear => substitute(linear, name, value);
    return {
      system: { equalities: [...remaining, ...rest].map((each) => replace(each)), inequalities: inequalities.map((each) => replace(each)) },
      restore: (model): void => { model.set(name, model.evaluate(value)); },
    };
  }

  // The variable to project out: an exact one if any, and of those the one giving the fewest inequalities.
  #choose(inequalities: readonly Linear[]): Bounds {
    const [first, ...names] = new Set(inequalities.flatMap(({ coefficients }) => [...coefficients.keys()]));
    let best = this.#weigh(first, inequalities);
    for (const name of names) {
      // Hardly any variable does better than an exact one with a single bound on each side.
      if (best.settled) { break; }
      const next = this.#weigh(name, inequalities);
      if (next.cost < best.cost) { best = next; }
    }
    return best.bounds;
  }

  #weigh(name: number, inequalities: readonly Linear[]): { readonly bounds: Bounds; readonly cost: number; readonly settled: boolean } {
    this.#budget.spend(inequalities.length);
    const bounds = boundsOf(name, inequalities);
    const pairs = bounds.lowers.length * bounds.uppers.length;
    const exact = isExact(bounds);
    return { bounds, cost: exact ? pairs - inequalities.length * inequalities.length : pairs, settled: exact && pairs <= 1 };
  }

  #project(bounds: Bounds): Reduced {
    this.#budget.spend(bounds.lowers.length * bounds.uppers.length);
    return {
      system: { equalities: [], inequalities: [...bounds.rest, ...shadow(bounds, "real")] },
      restore: (model): void => { assign(bounds, model); },
    };
  }

  // No projection is exact: an integer solution surely exists when the dark shadow has one, cannot when the real shadow
  // Has none, and otherwise lies close to a lower bound, on one of finitely many hyperplanes.
  #inexact(bounds: Bounds, inequalities: readonly Linear[]): Model | undefined {
    this.#budget.spend(bounds.lowers.length * bounds.uppers.length);
    const project = (kind: "dark" | "real"): Model | undefined => this.solve({ equalities: [], inequalities: [...bounds.rest, ...shadow(bounds, kind)] });
    const dark = project("dark");
    if (dark !== undefined) {
      assign(bounds, dark);
      return dark;
    }
    return project("real") === undefined ? undefined : this.#splinter(bounds, inequalities);
  }

  #splinter({ name, lowers, uppers }: Bounds, inequalities: readonly Linear[]): Model | undefined {
    const largest = greatest(uppers.map((upper) => coefficientOf(name, upper)));
    for (const lower of lowers) {
      const low = coefficientOf(name, lower);
      const last = floorDivide(largest * low - largest - low, largest);
      for (let distance = zero; distance <= last; distance += one) {
        this.#budget.spend(1);
        const model = this.solve({ equalities: [add(lower, constant(-distance))], inequalities });
        if (model !== undefined) { return model; }
      }
    }
    return undefined;
  }
}

export { Omega };

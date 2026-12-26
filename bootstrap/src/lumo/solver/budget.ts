import { OutOfStepsError } from "#src/lumo/solver/out-of-steps.ts";

// The only reason to give up: work is counted, never timed, so an answer is the same on every machine.
class Budget {
  readonly #limit: number;
  #used = 0;

  public constructor(limit: number) {
    this.#limit = limit;
  }

  public get used(): number { return this.#used; }

  public spend(steps: number): void {
    this.#used += steps;
    if (this.#used > this.#limit) { throw new OutOfStepsError(); }
  }
}

export { Budget };

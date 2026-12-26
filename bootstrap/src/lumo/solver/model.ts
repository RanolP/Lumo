import type { Linear } from "#src/lumo/solver/linear.ts";
import { zero } from "#src/lumo/solver/integer.ts";

// Far apart, so that variables nothing constrains rarely come out equal.
const spacing = 1009n;

// Integer values for variables. One that nothing has fixed takes its preferred value when first read.
class Model {
  readonly #values = new Map<number, bigint>();

  public preferred(name: number): bigint {
    return this.#values.get(name) ?? BigInt(name) * spacing;
  }

  public set(name: number, value: bigint): void {
    this.#values.set(name, value);
  }

  public evaluate({ coefficients, constant }: Linear): bigint {
    let sum = constant;
    for (const [name, coefficient] of coefficients) {
      const value = this.preferred(name);
      this.#values.set(name, value);
      sum += coefficient * value;
    }
    return sum;
  }

  public isZero(linear: Linear): boolean {
    return this.evaluate(linear) === zero;
  }
}

export { Model };

import { add, constant, divide, scale, subtract, variable } from "#src/lumo/solver/linear.ts";
import { floorDivide, gcd, magnitude, minusOne, one, zero } from "#src/lumo/solver/integer.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";

// How one equality removes a variable: the value to put in its place, and what is left of the equality.
interface Elimination {
  readonly name: number;
  readonly value: Linear;
  readonly remaining: readonly Linear[];
}

// The variable with the smallest coefficient, the lowest of them on a tie.
const pivotOf = ({ coefficients }: Linear): number => {
  const size = (name: number): bigint => magnitude(coefficients.get(name) ?? zero);
  return [...coefficients.keys()].toSorted((left, right) => {
    if (size(left) === size(right)) { return left - right; }
    return size(left) < size(right) ? -1 : 1;
  })[0];
};

// Replaces the variable by a fresh one minus the whole multiples of its coefficient in the other terms, which leaves the
// Equality with coefficients smaller than that one. Repeating this reaches a coefficient of 1.
const reduce = (equality: Linear, name: number, fresh: number): Linear => {
  const coefficient = equality.coefficients.get(name) ?? zero;
  let value = subtract(variable(fresh), constant(floorDivide(equality.constant, coefficient)));
  for (const other of equality.coefficients.keys()) {
    if (other !== name) { value = add(value, variable(other), -floorDivide(equality.coefficients.get(other) ?? zero, coefficient)); }
  }
  return value;
};

// How to remove a variable by an equality whose coefficients have no common divisor.
const solveFor = (equality: Linear, fresh: number): Elimination => {
  const name = pivotOf(equality);
  const coefficient = equality.coefficients.get(name) ?? zero;
  if (magnitude(coefficient) !== one) { return { name, value: reduce(equality, name, fresh), remaining: [equality] }; }
  // A coefficient of 1 or -1 gives the variable outright.
  const others = add(equality, variable(name), -coefficient);
  return { name, value: scale(others, coefficient * minusOne), remaining: [] };
};

// Undefined when the equality has no integer solution.
const eliminate = (equality: Linear, fresh: number): Elimination | "trivial" | undefined => {
  const divisor = gcd(equality.coefficients.values());
  if (divisor === zero) { return equality.constant === zero ? "trivial" : undefined; }
  return equality.constant % divisor === zero ? solveFor(divide(equality, divisor), fresh) : undefined;
};

export { eliminate };

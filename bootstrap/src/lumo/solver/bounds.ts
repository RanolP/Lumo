import { add, constant, scale, subtract } from "#src/lumo/solver/linear.ts";
import { floorDivide, magnitude, minusOne, one, zero } from "#src/lumo/solver/integer.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import type { Model } from "#src/lumo/solver/model.ts";

// The inequalities that bound one variable from below (positive coefficient) and from above (negative).
interface Bounds {
  readonly name: number;
  readonly lowers: readonly Linear[];
  readonly uppers: readonly Linear[];
  readonly rest: readonly Linear[];
}

const boundsOf = (name: number, inequalities: readonly Linear[]): Bounds => {
  const of = (inequality: Linear): bigint => inequality.coefficients.get(name) ?? zero;
  return {
    name,
    lowers: inequalities.filter((inequality) => of(inequality) > zero),
    uppers: inequalities.filter((inequality) => of(inequality) < zero),
    rest: inequalities.filter((inequality) => of(inequality) === zero),
  };
};

const coefficientOf = (name: number, inequality: Linear): bigint => magnitude(inequality.coefficients.get(name) ?? zero);

// Whether projecting the variable out loses nothing: every lower or every upper bound has coefficient one.
const isExact = ({ name, lowers, uppers }: Bounds): boolean =>
  lowers.every((lower) => coefficientOf(name, lower) === one) || uppers.every((upper) => coefficientOf(name, upper) === one);

// What the bounds say once the variable is gone. The real shadow holds wherever a rational value exists, the dark shadow
// Only where an integer one surely does.
const shadow = ({ name, lowers, uppers }: Bounds, kind: "dark" | "real"): Linear[] => lowers.flatMap((lower) => uppers.map((upper) => {
  const [low, high] = [coefficientOf(name, lower), coefficientOf(name, upper)];
  const combined = add(scale(lower, high), upper, low);
  return kind === "real" ? combined : subtract(combined, constant((high + minusOne) * (low + minusOne)));
}));

const clamp = (preferred: bigint, least: readonly bigint[], most: readonly bigint[]): bigint => {
  let value = preferred;
  for (const bound of least) { if (value < bound) { value = bound; } }
  for (const bound of most) { if (value > bound) { value = bound; } }
  return value;
};

// The least and most values each bound allows, the variable itself being zero in the model.
const limits = ({ name, lowers, uppers }: Bounds, model: Readonly<Model>): readonly [bigint[], bigint[]] => [
  lowers.map((lower) => -floorDivide(model.evaluate(lower), coefficientOf(name, lower))),
  uppers.map((upper) => floorDivide(model.evaluate(upper), coefficientOf(name, upper))),
];

// Sets the variable to the value within its bounds nearest the preferred one.
const assign = (bounds: Bounds, model: Readonly<Model>): void => {
  const { name } = bounds;
  const preferred = model.preferred(name);
  model.set(name, zero);
  const [least, most] = limits(bounds, model);
  model.set(name, clamp(preferred, least, most));
};

export { assign, boundsOf, coefficientOf, isExact, shadow };
export type { Bounds };

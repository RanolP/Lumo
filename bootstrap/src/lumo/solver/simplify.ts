import { divide, scale, shape } from "#src/lumo/solver/linear.ts";
import { gcd, minusOne, zero } from "#src/lumo/solver/integer.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";

// Every equality is linear = 0 and every inequality linear >= 0.
interface System {
  readonly equalities: readonly Linear[];
  readonly inequalities: readonly Linear[];
}

// Divides an inequality by the gcd of its coefficients, rounding the constant down: over the integers nothing is lost.
const tighten = (inequality: Linear): Linear => divide(inequality, gcd(inequality.coefficients.values()));

// The strongest inequality of each shape, or undefined when one is false by itself.
const strongest = (inequalities: readonly Linear[]): Readonly<ReadonlyMap<string, Linear>> | undefined => {
  if (inequalities.some(({ coefficients, constant }) => coefficients.size === 0 && constant < zero)) { return undefined; }
  const kept = new Map<string, Linear>();
  for (const inequality of inequalities.filter(({ coefficients }) => coefficients.size > 0).map((each) => tighten(each))) {
    const key = shape(inequality);
    const earlier = kept.get(key);
    if (earlier === undefined || inequality.constant < earlier.constant) { kept.set(key, inequality); }
  }
  return kept;
};

// Tightens, and turns a pair t + c >= 0, -t - c >= 0 into an equality. Undefined when the system has no solution.
const simplify = (inequalities: readonly Linear[]): System | undefined => {
  const kept = strongest(inequalities);
  if (kept === undefined) { return undefined; }
  // Of each opposite pair, the sum of the two constants: how far the bounds are apart.
  const slack = (inequality: Linear): bigint | undefined => {
    const opposite = kept.get(shape(scale(inequality, minusOne)));
    return opposite === undefined ? undefined : inequality.constant + opposite.constant;
  };
  const all = [...kept.values()];
  if (all.some((inequality) => (slack(inequality) ?? zero) < zero)) { return undefined; }
  const fixed = all.filter((inequality) => slack(inequality) === zero);
  // Both members of a fixed pair say the same equality: the one where the lowest variable counts positively is kept.
  const equalities = fixed.filter(({ coefficients }) => (coefficients.get(Math.min(...coefficients.keys())) ?? zero) > zero);
  return { equalities, inequalities: all.filter((inequality) => slack(inequality) !== zero) };
};

export { simplify };
export type { System };

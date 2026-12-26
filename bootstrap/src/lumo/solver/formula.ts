import type { Linear } from "#src/lumo/solver/linear.ts";

// Formulas over the nodes of a term table, with negation already pushed into the literals.
type Literal =
  // A bool node is asserted by equality with the true or the false node, never by a difference.
  | { readonly kind: "equal" | "differ"; readonly left: number; readonly right: number }
  | { readonly kind: "nonnegative"; readonly linear: Linear }
  // The node's value is not of this variant.
  | { readonly kind: "excludes"; readonly node: number; readonly variant: string };

type Formula =
  | Literal
  | { readonly kind: "all"; readonly of: readonly Formula[] }
  | { readonly kind: "any"; readonly of: readonly Formula[] };

const equal = (left: number, right: number): Literal => ({ kind: "equal", left, right });
const all = (of: readonly Formula[]): Formula => ({ kind: "all", of });
const any = (of: readonly Formula[]): Formula => ({ kind: "any", of });
const nonnegative = (linear: Linear): Literal => ({ kind: "nonnegative", linear });

export { all, any, equal, nonnegative };
export type { Formula, Literal };

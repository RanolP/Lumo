// The solver's input language. It is its own: nothing here comes from the parser, typing or lowering.

type Sort =
  | { readonly kind: "bool" }
  | { readonly kind: "int" }
  // Values the solver knows nothing about, as floats are: only identity relates them.
  | { readonly kind: "opaque"; readonly name: string }
  | { readonly kind: "data"; readonly name: string };

interface Field { readonly name: string; readonly sort: Sort }
interface Variant { readonly name: string; readonly fields: readonly Field[] }
// An enum, or a struct as an enum of one variant.
interface DataDeclaration { readonly name: string; readonly variants: readonly Variant[] }

interface VariantReference { readonly data: string; readonly variant: string }

type Term =
  | { readonly kind: "int"; readonly value: bigint }
  | { readonly kind: "bool"; readonly value: boolean }
  // An uninterpreted function, or a variable when it takes no arguments. Equal symbols are one function; the caller puts
  // Whatever tells two functions apart, the chosen impl among it, into the symbol.
  | { readonly kind: "apply"; readonly symbol: string; readonly sort: Sort; readonly args: readonly Term[] }
  | { readonly kind: "not"; readonly arg: Term }
  | { readonly kind: "and" | "or"; readonly args: readonly Term[] }
  // On bools, equal is "if and only if".
  | { readonly kind: "equal"; readonly left: Term; readonly right: Term }
  | { readonly kind: "implies"; readonly left: Term; readonly right: Term }
  | { readonly kind: "less" | "atMost"; readonly left: Term; readonly right: Term }
  | { readonly kind: "add" | "subtract" | "multiply"; readonly left: Term; readonly right: Term }
  | (VariantReference & { readonly kind: "construct"; readonly args: readonly Term[] })
  // Unconstrained on a value of another variant.
  | (VariantReference & { readonly kind: "field"; readonly field: string; readonly arg: Term })
  | (VariantReference & { readonly kind: "is"; readonly arg: Term });

// Does the goal hold in every model of the facts?
interface Problem {
  readonly datas: readonly DataDeclaration[];
  readonly facts: readonly Term[];
  readonly goal: Term;
}

export type { DataDeclaration, Field, Problem, Sort, Term, Variant, VariantReference };

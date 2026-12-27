// The terms the prover builds again and again.
import type { Term } from "#src/lumo/solver/syntax.ts";

const truth: Term = { kind: "bool", value: true };
const falsity: Term = { kind: "bool", value: false };
// A literal's negation is a literal, so that what is never taken drops out of a disjunction.
const not = (arg: Term): Term => arg.kind === "bool" ? { kind: "bool", value: !arg.value } : { kind: "not", arg };
const equal = (left: Term, right: Term): Term => ({ kind: "equal", left, right });

// Those that say something: a condition that is true does not.
const given = (conditions: readonly Term[]): readonly Term[] => conditions.filter((condition) => !(condition.kind === "bool" && condition.value));

const isFalse = (term: Term): boolean => term.kind === "bool" && !term.value;

const any = (args: readonly Term[]): Term => {
  const parts = args.filter((arg) => !isFalse(arg));
  if (parts.length === 0) { return falsity; }
  return parts.length === 1 ? parts[0] : { kind: "or", args: parts };
};

const all = (args: readonly Term[]): Term => {
  if (args.some((arg) => isFalse(arg))) { return falsity; }
  const parts = given(args.flatMap((arg) => arg.kind === "and" ? arg.args : [arg]));
  if (parts.length === 0) { return truth; }
  return parts.length === 1 ? parts[0] : { kind: "and", args: parts };
};

export { all, any, equal, falsity, given, not, truth };

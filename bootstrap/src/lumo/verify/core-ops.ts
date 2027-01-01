// The calls whose meaning the prover knows: core's `!` and comparisons, its integer impls' arithmetic and the operations of targets' types.
import type { Expression } from "#src/lumo/typing/elaborated.ts";
import type { Resolution } from "#src/lumo/typing/types.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { intSort } from "#src/lumo/verify/sorts.ts";

type Call = Extract<Expression, { readonly kind: "call" }>;
type Meaning = (...operands: readonly Term[]) => Term;

const comparisons: ReadonlyMap<string, Meaning> = new Map<string, Meaning>([
  ["_L4core2eq", (left, right): Term => ({ kind: "equal", left, right })],
  ["_L4core2ne", (left, right): Term => ({ kind: "not", arg: { kind: "equal", left, right } })],
  ["_L4core2lt", (left, right): Term => ({ kind: "less", left, right })],
  ["_L4core2le", (left, right): Term => ({ kind: "atMost", left, right })],
  ["_L4core2gt", (left, right): Term => ({ kind: "less", left: right, right: left })],
  ["_L4core2ge", (left, right): Term => ({ kind: "atMost", left: right, right: left })],
]);
const negation = "_L4core3not";

// Division and remainder are unknown functions of their operands: the solver has no division.
const unknown = (symbol: string): Meaning => (left, right): Term => ({ kind: "apply", symbol, sort: intSort, args: [left, right] });
const arithmetic: ReadonlyMap<string, Meaning> = new Map<string, Meaning>([
  ["Add", (left, right): Term => ({ kind: "add", left, right })],
  ["Sub", (left, right): Term => ({ kind: "subtract", left, right })],
  ["Mul", (left, right): Term => ({ kind: "multiply", left, right })],
  ["Div", unknown("core /")],
  ["Rem", unknown("core %")],
  ["Neg", (right): Term => ({ kind: "subtract", left: { kind: "int", value: 0n }, right })],
]);

// The impl the compiler gives core's caps at integer types, which no with chose and no program can write.
const isIntegerImpl = (resolution: Resolution | undefined): boolean => resolution?.impl.module === "core" && resolution.impl.name === undefined && resolution.impl.inline === undefined
  && resolution.instance.arguments.every((argument) => argument.kind === "integer");

// What a call computes when core's integer impl was selected for it, and undefined otherwise.
const integerMeaning = (call: Call): Meaning | undefined => {
  const [instance] = call.instances;
  if (call.callee.kind !== "reference" || !isIntegerImpl(instance)) { return undefined; }
  const { binding } = call.callee;
  // A name a program may give a local says nothing: what is core's is told by what it names.
  if (binding.kind === "function") { return comparisons.get(binding.name); }
  return binding.capability?.module === "core" ? arithmetic.get(binding.capability.name) : undefined;
};

const isNot = (call: Call): boolean => call.callee.kind === "reference" && call.callee.binding.kind === "function" && call.callee.binding.name === negation;

// An operation of a cap whose target gives it types, which changes nothing and requires nothing: a function of its arguments.
const isTargetOperation = (call: Call): boolean => {
  if (call.callee.kind !== "reference" || call.callee.binding.kind !== "operation" || call.callee.binding.capability?.targets !== true) { return false; }
  const { type } = call.callee.binding;
  return type.kind === "function" && type.modes === undefined && type.effects.length === 1;
};

export { integerMeaning, isTargetOperation, isNot };
export type { Call };

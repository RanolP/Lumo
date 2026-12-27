/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// What a call gives, and what is known once it has returned.
import type { Context, Promise_ } from "#src/lumo/verify/context.ts";
import { integerMeaning, isBytesGet, isNot } from "#src/lumo/verify/core-ops.ts";
import type { Call } from "#src/lumo/verify/core-ops.ts";
import type { Evaluator } from "#src/lumo/verify/evaluate.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import type { Type } from "#src/lumo/typing/types.ts";
import { not } from "#src/lumo/verify/terms.ts";
import { typeKey } from "#src/lumo/verify/sorts.ts";

// The name a program wrote a global as: the last of an LTIR name's length-prefixed segments.
const lastSegment = (segments: string): string => {
  const digits = /^\d*/u.exec(segments)?.[0] ?? "";
  const end = digits.length + Number(digits);
  return digits !== "" && end < segments.length ? lastSegment(segments.slice(end)) : segments.slice(digits.length);
};
const readable = (name: string): string => name.startsWith("_L") ? lastSegment(name.slice("_L".length)) : name;

const nameOf = ({ callee }: Call): string => callee.kind === "reference" ? callee.binding.name : "call";

// The value a call gives: one function of its arguments for a stable fn, and otherwise a new value.
const outcome = (at: Evaluator, expression: Call, args: readonly Term[]): Term => {
  const { callee, type, typeArguments } = expression;
  const name = nameOf(expression);
  const written = readable(name);
  const { stable, trusted } = at.context.program;
  const known = stable.has(name) || (trusted.bytes && isBytesGet(expression));
  if (!(callee.kind === "reference" && callee.binding.kind === "function" && known)) { return at.unknown(written, type); }
  const symbol = `${name}[${typeArguments.map((argument) => typeKey(at.typed(argument))).join(",")}]`;
  at.context.named(symbol, written);
  return { kind: "apply", symbol, sort: at.sortOf(type), args };
};

// Takes a callee's ensures at these arguments and this result.
const keep = (at: Evaluator, expression: Call, { promise, values }: { readonly promise: Promise_; readonly values: readonly Term[] }): void => {
  const { signature, contract } = promise;
  if (signature.modes !== undefined || expression.typeArguments.length !== signature.typeParameters.length) { return; }
  const types = new Map(signature.typeParameters.map((parameter, index) => [parameter, at.typed(expression.typeArguments[index])]));
  const env = new Map([...contract.parameters, contract.result].map((binding, index) => [binding, values[index]]));
  const inside = at.specification(env, types);
  for (const clause of contract.clauses) { inside.assume(inside.condition(clause.condition)); }
};

const promiseOf = (context: Context, expression: Call): Promise_ | undefined => {
  const { callee } = expression;
  return callee.kind === "reference" && callee.binding.kind === "function" ? context.program.promised(callee.binding.name) : undefined;
};

const applied = (at: Evaluator, expression: Call, args: readonly Term[]): Term => {
  const result = outcome(at, expression, args);
  // A condition runs nothing, so a fn it names promises it nothing.
  const promise = at.spec ? undefined : promiseOf(at.context, expression);
  if (promise !== undefined) { keep(at, expression, { promise, values: [...args, result] }); }
  at.ranged(result, expression.type);
  return result;
};

// Core's integer impl computes; any other call is applied.
const computed = (at: Evaluator, expression: Call, args: readonly Term[]): Term => {
  const meaning = at.context.program.trusted.arithmetic ? integerMeaning(expression) : undefined;
  if (meaning === undefined) { return applied(at, expression, args); }
  const value = meaning(args[0], args[1]);
  at.ranged(value, expression.type);
  return value;
};

// Whether a value of the type holds one whose where must hold.
const holdsInvariant = (at: Evaluator, type: Type): boolean => {
  if (type.kind === "tuple") { return type.elements.some((element) => holdsInvariant(at, element)); }
  return type.kind === "enum" && (at.context.program.invariant(type) !== undefined || type.arguments.some((argument) => holdsInvariant(at, argument)));
};

// A cap operation's result comes from whatever implements it, which may be the platform.
const refuseUncheckable = (at: Evaluator, { callee, type, loc }: Call): void => {
  if (!at.spec && callee.kind === "reference" && callee.binding.kind === "operation" && holdsInvariant(at, at.typed(type))) { throw new LumoSyntaxError(loc, "the where of a value a cap operation gives cannot be checked yet"); }
};

const called = (at: Evaluator, expression: Call, args: readonly Term[]): Term => {
  if (expression.callee.kind !== "reference") {
    at.value(expression.callee);
    return at.unknown("call", expression.type);
  }
  refuseUncheckable(at, expression);
  return isNot(expression) ? not(args[0]) : computed(at, expression, args);
};

export { called, holdsInvariant };

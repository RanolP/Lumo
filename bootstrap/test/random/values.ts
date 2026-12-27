/* oxlint-disable eslint/max-classes-per-file, eslint/max-statements, eslint/no-magic-numbers, unicorn/custom-error-definition, oxc/no-map-spread -- the bounds of the integer types, and the two ways a run ends early */
// What the interpreter computes with: arithmetic that traps, values with their wheres, and pattern matching.
import type { Operator, Pattern, Type, Value } from "./language.ts";

// A trap or a divergence: it satisfies any contract.
class Halt extends Error {}
// A value that left while breaking a where.
class Broken extends Error {}

const bounds: Readonly<Partial<Record<Type, readonly [bigint, bigint]>>> = {
  u8: [0n, 255n], i32: [-2_147_483_648n, 2_147_483_647n], i64: [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n],
};

const checked = (value: bigint, type: Type): bigint => {
  const range = bounds[type];
  if (range !== undefined && (value < range[0] || value > range[1])) { throw new Halt(); }
  return value;
};

const arithmetic = (operator: Operator, type: Type, [left, right]: readonly [Value, Value]): Value => {
  if (operator === "==") { return left === right; }
  if (operator === "!=") { return left !== right; }
  if (typeof left !== "bigint" || typeof right !== "bigint") { throw new TypeError("internal error: arithmetic on no integer"); }
  if (operator === "<") { return left < right; }
  if (operator === "<=") { return left <= right; }
  return checked(operator === "+" ? left + right : left - right, type);
};

const whole = (value: Value): boolean => {
  if (typeof value !== "object") { return true; }
  if (value.tag === "R" && value.fields[0] > value.fields[1]) { return false; }
  return value.fields.every((field) => whole(field));
};

const leaves = (value: Value): Value => {
  if (!whole(value)) { throw new Broken(); }
  return value;
};

const fieldsOf = (value: Value): readonly Value[] => {
  if (typeof value !== "object") { throw new TypeError("internal error: no fields"); }
  return value.fields;
};

type Bindings = readonly (readonly [string, Value])[];

// The ways a pattern matches, in the order its alternatives are tried: an or-pattern's left to right, and the leftmost
// Part's alternatives slowest.
const ways = (pattern: Pattern, value: Value): readonly Bindings[] => {
  switch (pattern.kind) {
    case "bind": { return [[[pattern.name, value]]]; }
    case "wildcard": { return [[]]; }
    case "literal": { return pattern.value === value ? [[]] : []; }
    case "or": { return pattern.alternatives.flatMap((each) => ways(each, value)); }
    case "made": {
      if (typeof value !== "object" || value.tag !== pattern.tag) { return []; }
      let found: readonly Bindings[] = [[]];
      for (const [index, field] of pattern.fields.entries()) {
        const inner = ways(field, value.fields[index]);
        found = found.flatMap((before) => inner.map((after) => [...before, ...after]));
      }
      return found;
    }
    default: { const exhaustive: never = pattern; return exhaustive; }
  }
};

export { arithmetic, Broken, checked, fieldsOf, Halt, leaves, ways, whole };

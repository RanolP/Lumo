import type { Cases, Comput, Loc, Parameter, Type, Value } from "#src/syntax.ts";
import { childrenOf, patternNames } from "#src/scope/traverse.ts";
import { dispatch } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";

type Term = Value | Comput;
// The names that are not linear values: the global functions, the joins, and the parameters that are computations, which are
// Called any number of times and never consumed. Which parameters of a function inside are, `computation` tells.
interface Globals { readonly names: Readonly<ReadonlySet<string>>; readonly computation: (type: Type) => boolean }
const withNames = (globals: Globals, names: readonly string[]): Globals => names.length === 0 ? globals : { ...globals, names: new Set([...globals.names, ...names]) };
const withComputations = (globals: Globals, parameters: readonly Parameter[]): Globals => withNames(globals, parameters.filter(({ type }) => globals.computation(type)).map(({ name }) => name));
type Counts = Readonly<ReadonlyMap<string, number>>;
type UsageOf = (expression: Term, globals: Globals) => Map<string, number>;
// A node's use counts, given the names that are not linear values and the counter for its children.
type Count = (globals: Globals, usage: UsageOf) => Map<string, number>;

const requireLinear = (name: string, counts: Counts, loc: Loc): void => {
  const count = counts.get(name) ?? 0;
  if (count > 1) {fail(loc, `linear value '${name}' must be consumed exactly once, found ${count} uses`);}
};

const merge = (...maps: readonly Counts[]): Map<string, number> => {
  const result = new Map<string, number>();
  for (const map of maps) {for (const [name, count] of map) {result.set(name, (result.get(name) ?? 0) + count);}}
  return result;
};

const without = (counts: Counts, names: readonly string[]): Map<string, number> => {
  const result = new Map(counts);
  for (const name of names) {result.delete(name);}
  return result;
};

// Every match branch must consume the same linear values the same number of times.
const requireSameUsage = (branches: readonly Counts[], loc: Loc): void => {
  const [first = new Map<string, number>(), ...rest] = branches;
  for (const branch of rest) {
    for (const name of new Set([...first.keys(), ...branch.keys()])) {
      if ((first.get(name) ?? 0) !== (branch.get(name) ?? 0)) {fail(loc, `linear value '${name}' is never consumed`);}
    }
  }
};

const none = (): Count => () => new Map<string, number>();

// A join name is treated as a value global inside both join children.
const childrenUsage = (expression: Term): Count => (globals, usage) => merge(...childrenOf(expression).map((child) => {
  const childGlobals = withNames(globals, child.binds.joins.map((binder) => binder.name));
  return without(usage(child.node, childGlobals), child.binds.values.map((binder) => binder.name));
}));

const usageCases: Cases<Term, Count> = {
  name: (expression) => (globals) => globals.names.has(expression.name) ? new Map<string, number>() : new Map([[expression.name, 1]]),
  tag: none,
  dup: (expression) => () => {
    if (expression.value.kind !== "name") {fail(expression.loc, "dup requires a linear variable name");}
    return new Map<string, number>();
  },
  let: (expression) => (globals, usage) => {
    const body = usage(expression.body, globals);
    if (expression.name !== "_") {requireLinear(expression.name, body, expression.loc);}
    return merge(usage(expression.value, globals), without(body, [expression.name]));
  },
  match: (expression) => (globals, usage) => {
    const branches = expression.cases.map((matchCase) => without(usage(matchCase.body, globals), patternNames(matchCase.pattern)));
    requireSameUsage(branches, expression.loc);
    return merge(usage(expression.value, globals), branches[0] ?? new Map<string, number>());
  },
  tuple: childrenUsage,
  thunk: childrenUsage,
  roll: childrenUsage,
  unroll: childrenUsage,
  force: childrenUsage,
  return: childrenUsage,
  drop: childrenUsage,
  assertValue: childrenUsage,
  assertComput: childrenUsage,
  call: childrenUsage,
  perform: childrenUsage,
  bundleAccess: childrenUsage,
  bundle: childrenUsage,
  handler: childrenUsage,
  function: (expression) => (globals, usage) => childrenUsage(expression)(withComputations(globals, expression.parameters), usage),
  jump: childrenUsage,
  with: childrenUsage,
  abort: childrenUsage,
};

export const usage: UsageOf = (expression, globals) => dispatch(expression, usageCases)(globals, usage);

export { requireLinear, withComputations };
export type { Globals };

import type { Cases, Comput, Loc, MatchCase, Value } from "#src/syntax.ts";
import { childrenOf, patternNames, withBodyOwns } from "#src/scope/traverse.ts";
import { usage, withComputations } from "#src/linearity/usage.ts";
import type { Globals } from "#src/linearity/usage.ts";
import { dispatch } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { handlersOf } from "#src/with-entries.ts";

type Term = Value | Comput;
type Of<Kind extends Term["kind"]> = Extract<Term, { kind: Kind }>;
// Each linear value in scope, mapped to how many times it may still be consumed.
type Counts = Readonly<ReadonlyMap<string, number>>;
// A place that consumes a linear value.
interface Use { readonly name: string; readonly loc: Loc }
interface Consumption {
  readonly globals: Globals;
  readonly visit: (node: Term, counts: Counts) => Counts;
  // The same check where `globals` are the names that are not linear values.
  readonly within: (globals: Globals) => Consumption;
}
// The counts after a node runs, given the counts before it.
type Step = (counts: Counts, consumption: Consumption) => Counts;

const requireConsumed = (name: string, loc: Loc, counts: Counts): void => {
  if ((counts.get(name) ?? 0) > 0) {fail(loc, `linear value '${name}' is never consumed`);}
};

const consume = (use: Use, counts: Counts, globals: Globals): Counts => {
  if (globals.names.has(use.name) || !counts.has(use.name)) {return counts;}
  const available = counts.get(use.name) ?? 0;
  if (available < 1) {fail(use.loc, `linear value '${use.name}' used after it was consumed`);}
  return new Map(counts).set(use.name, available - 1);
};

// A binder's scope has ended: the name it shadowed, if any, is back.
const restored = (counts: Counts, name: string, previous: number | undefined): Counts => {
  const result = new Map(counts);
  if (previous === undefined) {result.delete(name);}
  else {result.set(name, previous);}
  return result;
};

const checkClosed = (expression: Term, names: readonly string[], consumption: Consumption): void => {
  const after = consumption.visit(expression, new Map(names.map((name) => [name, 1])));
  for (const name of names) {requireConsumed(name, expression.loc, after);}
};

// A closure consumes what it captures when it is built; its body is checked on its own.
const closureStep = (node: Of<"thunk" | "function">): Step => (counts, consumption) => {
  const globals = node.kind === "function" ? withComputations(consumption.globals, node.parameters) : consumption.globals;
  const parameters = node.kind === "function" ? node.parameters.map(({ name }) => name).filter((name) => !globals.names.has(name)) : [];
  const captures = [...usage(node.body, globals).keys()].filter((name) => !parameters.includes(name));
  let after = counts;
  for (const name of captures) {after = consume({ name, loc: node.loc }, after, consumption.globals);}
  checkClosed(node.body, [...parameters, ...captures], consumption.within(globals));
  return after;
};

const dupStep = (node: Of<"dup">): Step => (counts, { globals }) => {
  if (node.value.kind !== "name") {fail(node.loc, "dup requires a linear variable name");}
  const { name } = node.value;
  if (globals.names.has(name) || !counts.has(name)) {return counts;}
  if ((counts.get(name) ?? 0) < 1) {fail(node.loc, `linear value '${name}' duplicated after it was consumed`);}
  return counts;
};

const letStep = (node: Of<"let">): Step => (counts, consumption) => {
  const valued = consumption.visit(node.value, counts);
  if (node.name === "_") {return consumption.visit(node.body, valued);}
  const after = consumption.visit(node.body, new Map(valued).set(node.name, 1));
  requireConsumed(node.name, node.loc, after);
  return restored(after, node.name, valued.get(node.name));
};

const branchCounts = (matchCase: MatchCase, counts: Counts, consumption: Consumption): Counts => {
  const bound = patternNames(matchCase.pattern);
  const previous = new Map(bound.map((name) => [name, counts.get(name)]));
  const entered = new Map(counts);
  for (const name of bound) {entered.set(name, 1);}
  let after = consumption.visit(matchCase.body, entered);
  for (const name of bound) {
    requireConsumed(name, matchCase.loc, after);
    after = restored(after, name, previous.get(name));
  }
  return after;
};

const requireSameConsumption = (first: Counts, branch: Counts, loc: Loc): void => {
  for (const name of new Set([...first.keys(), ...branch.keys()])) {
    if ((branch.get(name) ?? 0) !== (first.get(name) ?? 0)) {fail(loc, `linear value '${name}' is never consumed`);}
  }
};

// Every branch must leave the same counts; the first branch's counts continue after the match.
const matchStep = (node: Of<"match">): Step => (counts, consumption) => {
  const matched = consumption.visit(node.value, counts);
  if (node.cases.length === 0) {return matched;}
  const [head, ...rest] = node.cases;
  const first = branchCounts(head, matched, consumption);
  for (const matchCase of rest) {requireSameConsumption(first, branchCounts(matchCase, matched, consumption), matchCase.loc);}
  return first;
};

const withStep = (node: Of<"with">): Step => (counts, consumption) => {
  let handled = counts;
  for (const entry of handlersOf(node.entries)) {handled = consumption.visit(entry.handler, handled);}
  // The body and the join bodies are checked against only the names they own, so an abort inside them does not demand the names this with keeps.
  const owned = new Map(withBodyOwns(node, [...handled.keys()]).map((name) => [name, handled.get(name) ?? 0]));
  const after = consumption.visit(node.body, owned);
  const result = new Map(handled);
  for (const [name, count] of after) {if (result.has(name)) {result.set(name, count);}}
  return result;
};

const abortStep = (node: Of<"abort">): Step => (counts, consumption) => {
  const after = consumption.visit(node.value, counts);
  for (const [name, count] of after) {if (count > 0) {fail(node.loc, `linear value '${name}' is never consumed before abort`);}}
  return after;
};

// None of the remaining kinds bind values.
const childrenStep = (node: Term): Step => (counts, consumption) => {
  let after = counts;
  for (const child of childrenOf(node)) {after = consumption.visit(child.node, after);}
  return after;
};

const consumptionCases: Cases<Term, Step> = {
  name: (node) => (counts, { globals }) => consume(node, counts, globals),
  thunk: closureStep,
  function: closureStep,
  dup: dupStep,
  let: letStep,
  match: matchStep,
  with: withStep,
  abort: abortStep,
  tag: childrenStep,
  tuple: childrenStep,
  roll: childrenStep,
  unroll: childrenStep,
  force: childrenStep,
  return: childrenStep,
  drop: childrenStep,
  assertValue: childrenStep,
  assertComput: childrenStep,
  call: childrenStep,
  perform: childrenStep,
  bundleAccess: childrenStep,
  bundle: childrenStep,
  handler: childrenStep,
  jump: childrenStep,
};

export const checkConsumptionOrder = (expression: Term, names: readonly string[], globals: Globals): void => {
  const within = (known: Globals): Consumption => {
    const consumption: Consumption = { globals: known, within, visit: (node, counts) => dispatch(node, consumptionCases)(counts, consumption) };
    return consumption;
  };
  checkClosed(expression, names, within(globals));
};

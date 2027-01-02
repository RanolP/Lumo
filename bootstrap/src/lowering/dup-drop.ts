import type { Cases, Comput, Loc, Value, WithEntry } from "#src/syntax.ts";
import { computChild, mapComputChildren, mapValueChildren, renameFreeValue, freeNames as scopeFreeNames } from "#src/scope/traverse.ts";
import { entryComputs, handlersOf, joinsOf } from "#src/with-entries.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import { dispatch } from "#src/syntax.ts";

type Term = Value | Comput;
type Of<Kind extends Term["kind"]> = Extract<Term, { kind: Kind }>;
interface Copy { readonly copy: string; readonly loc: Loc }
// A rebuilt node and the copies its value slots took, which the nearest enclosing computation binds before it runs.
interface Hoisted<Node> { readonly node: Node; readonly copies: readonly Copy[] }

// One managed name's pass: the name, the fresh-name supply, its use counter, and the two mutually recursive rewrites.
interface Pass {
  readonly name: string;
  readonly fresh: () => string;
  readonly uses: (node: Term) => number;
  // Whether the thunk or function captures the name.
  readonly captures: (node: Of<"thunk" | "function">) => boolean;
  readonly value: (node: Value, after: number) => Hoisted<Value>;
  readonly comput: (node: Comput, after: number) => Comput;
}
// Where a node sits in its name's pass: how many uses of the name run after it.
interface Position { readonly pass: Pass; readonly after: number }

// The names a thunk or function captures, each found once for every pass of one manage: terms are immutable, and a pass
// Rebuilds only the nodes it copies into.
type Captured = (node: Of<"thunk" | "function">) => ReadonlySet<string>;
const capturing = (): Captured => {
  const found = new Map<Term, ReadonlySet<string>>();
  return (node) => {
    const known = found.get(node) ?? new Set(scopeFreeNames(node.body, { values: node.kind === "function" ? node.parameters.map((parameter) => parameter.name) : [] }).values);
    found.set(node, known);
    return known;
  };
};

interface Counting { readonly name: string; readonly count: (node: Term) => number; readonly captured: Captured }
type Count = (counting: Counting) => number;

const sum = (items: readonly Term[], counting: Readonly<Pick<Counting, "count">>): number => items.reduce((total, item) => total + counting.count(item), 0);
const countNone = (): Count => () => 0;
const countCaptured = (node: Of<"thunk" | "function">): Count => ({ name, captured }) => captured(node).has(name) ? 1 : 0;
const countValue = (node: Of<"roll" | "unroll" | "force" | "return" | "drop" | "assertValue" | "assertComput" | "abort">): Count => (counting) => counting.count(node.value);
const countArguments = (node: Of<"perform" | "jump">): Count => (counting) => sum(node.arguments, counting);

// A match counts its most demanding branch, since only one branch runs.
const countCases: Cases<Term, Count> = {
  name: (node) => ({ name }) => node.name === name ? 1 : 0,
  tag: countNone,
  dup: countNone,
  thunk: countCaptured,
  function: countCaptured,
  roll: countValue,
  unroll: countValue,
  force: countValue,
  return: countValue,
  drop: countValue,
  assertValue: countValue,
  assertComput: countValue,
  abort: countValue,
  tuple: (node) => (counting) => sum(node.items, counting),
  call: (node) => (counting) => counting.count(node.callee) + sum(node.arguments, counting),
  perform: countArguments,
  jump: countArguments,
  bundleAccess: (node) => (counting) => counting.count(node.bundle),
  bundle: (node) => (counting) => sum(node.entries.map((entry) => entry.value), counting),
  handler: (node) => (counting) => sum(node.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)), counting),
  let: (node) => (counting) => counting.count(node.value) + counting.count(node.body),
  match: (node) => (counting) => counting.count(node.value) + Math.max(0, ...node.cases.map((matchCase) => counting.count(matchCase.body))),
  with: (node) => (counting) => sum(entryComputs(node.entries), counting) + counting.count(node.body),
};

// How often the name is used in a node, counted once for each node of the pass: a let asks it of its body, and a run of
// Siblings of the ones after each, so counting again made a chain of lets quadratic.
const usesOf = (name: string, captured: Captured): ((node: Term) => number) => {
  const counted = new Map<Term, number>();
  const counting: Counting = {
    name,
    captured,
    count: (node) => {
      const known = counted.get(node) ?? dispatch(node, countCases)(counting);
      counted.set(node, known);
      return known;
    },
  };
  return counting.count;
};

const dupLet = (name: string, { copy, loc }: Copy, body: Comput): Comput => ({ kind: "let", name: copy, value: { kind: "dup", value: { kind: "name", name, loc }, loc }, body, loc });

const sequenceDrop = (body: Comput, name: string): Comput => ({
  kind: "let",
  name: "_",
  value: { kind: "drop", value: { kind: "name", name, loc: body.loc }, loc: body.loc },
  body,
  loc: body.loc,
});

const kept = <Node>(node: Node): Hoisted<Node> => ({ node, copies: [] });

// Each item runs before its later siblings, so their uses count as after it.
const afterEach = <Item extends Term, Out>(items: readonly Item[], position: Position, each: (item: Item, after: number) => Out): Out[] =>
  items.map((item, index) => each(item, position.after + sum(items.slice(index + 1), { count: position.pass.uses })));

const gathered = (hoisted: readonly Hoisted<Value>[]): Hoisted<Value[]> => ({ node: hoisted.map((item) => item.node), copies: hoisted.flatMap((item) => item.copies) });

const bindCopies = (name: string, hoisted: Hoisted<Comput>): Comput => {
  let result = hoisted.node;
  for (const copy of hoisted.copies.toReversed()) {result = dupLet(name, copy, result);}
  return result;
};

type HoistValue = (position: Position) => Hoisted<Value>;

const hoistWrapped = (node: Of<"roll" | "unroll" | "assertValue">): HoistValue => ({ pass, after }) => {
  const inner = pass.value(node.value, after);
  return { node: { ...node, value: inner.node }, copies: inner.copies };
};

// A use that is not the last takes a copy; the last use takes the name itself.
const valueCases: Cases<Value, HoistValue> = {
  name: (node) => ({ pass, after }) => {
    if (node.name !== pass.name || after === 0) {return kept(node);}
    const copy = pass.fresh();
    return { node: { ...node, name: copy }, copies: [{ copy, loc: node.loc }] };
  },
  tag: (node) => () => kept(node),
  thunk: (node) => ({ pass, after }) => {
    if (after === 0 || !pass.captures(node)) {return kept(node);}
    const copy = pass.fresh();
    return { node: { ...node, body: renameFreeValue(node.body, pass.name, copy) }, copies: [{ copy, loc: node.loc }] };
  },
  roll: hoistWrapped,
  unroll: hoistWrapped,
  assertValue: hoistWrapped,
  tuple: (node) => (position) => {
    const items = gathered(afterEach(node.items, position, position.pass.value));
    return { node: { ...node, items: items.node }, copies: items.copies };
  },
};

type HoistComput = (position: Position) => Hoisted<Comput>;

const hoistValueSlot = (node: Of<"force" | "return" | "drop" | "abort">): HoistComput => ({ pass, after }) => {
  const value = pass.value(node.value, after);
  return { node: { ...node, value: value.node }, copies: value.copies };
};

const hoistArguments = (node: Of<"perform" | "jump">): HoistComput => (position) => {
  const values = gathered(afterEach(node.arguments, position, position.pass.value));
  return { node: { ...node, arguments: values.node }, copies: values.copies };
};

const hoistCall = (node: Of<"call">): HoistComput => (position) => {
  const { pass, after } = position;
  // A name callee is a global function, never a managed local.
  const callee = node.callee.kind === "name" ? node.callee : pass.comput(node.callee, after + sum(node.arguments, { count: pass.uses }));
  const values = gathered(afterEach(node.arguments, position, pass.value));
  return { node: { ...node, callee, arguments: values.node }, copies: values.copies };
};

const hoistFunction = (node: Of<"function">): HoistComput => ({ pass, after }) => {
  if (!pass.captures(node) || after === 0) {return kept(node);}
  const copy = pass.fresh();
  return kept(dupLet(pass.name, { copy, loc: node.loc }, { ...node, body: renameFreeValue(node.body, pass.name, copy) }));
};

// A clause that captures a name used after it takes a copy, which is made before the handler: a clause stays a function.
const clauseCopy = (value: Comput): { readonly clause: Comput; readonly copy?: Copy } => value.kind === "let" && value.value.kind === "dup" && value.value.value.kind === "name" && value.body.kind === "function"
  ? { clause: value.body, copy: { copy: value.name, loc: value.loc } }
  : { clause: value };

const hoistHandler = (node: Of<"handler">): HoistComput => (position) => {
  const values = afterEach(node.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)), position, position.pass.comput).map((value) => clauseCopy(value));
  // Each capability's entries sit in the flattened list after the entries of the capabilities before it.
  const capabilities = node.capabilities.map((capability, capabilityIndex) => {
    const offset = node.capabilities.slice(0, capabilityIndex).reduce((total, earlier) => total + earlier.entries.length, 0);
    return { ...capability, entries: capability.entries.map((entry, index) => ({ ...entry, value: values[offset + index]?.clause ?? entry.value })) };
  });
  const copies = values.flatMap(({ copy }) => copy === undefined ? [] : [copy]);
  let result: Comput = { ...node, capabilities };
  for (const copy of copies.toReversed()) {result = dupLet(position.pass.name, copy, result);}
  return kept(result);
};

// A branch that never uses the name, when another branch does, drops it on entry.
const hoistMatch = (node: Of<"match">): HoistComput => ({ pass, after }) => {
  const branchMaximum = Math.max(0, ...node.cases.map((matchCase) => pass.uses(matchCase.body)));
  const value = pass.value(node.value, after + branchMaximum);
  const cases = node.cases.map((matchCase) => {
    const body = pass.uses(matchCase.body) === 0 && after === 0 && branchMaximum > 0 ? sequenceDrop(matchCase.body, pass.name) : pass.comput(matchCase.body, after);
    return { ...matchCase, body };
  });
  return { node: { ...node, value: value.node, cases }, copies: value.copies };
};

// Handlers install first, then the body or a join runs, and a join may run after the body or another join, so each entry counts the uses that can run after it.
const hoistWith = (node: Of<"with">): HoistComput => ({ pass, after }) => {
  const uses = (items: readonly Comput[]): number => sum(items, { count: pass.uses });
  const handlers = handlersOf(node.entries).map((entry) => entry.handler);
  const joins = joinsOf(node.entries).map((entry) => entry.joinBody);
  const entries = node.entries.map((entry): WithEntry => {
    if (entry.kind === "joinEntry") {return { ...entry, joinBody: pass.comput(entry.joinBody, after + pass.uses(node.body) + uses(joins.filter((other) => other !== entry.joinBody))) };}
    const later = handlers.slice(handlers.indexOf(entry.handler) + 1);
    return { ...entry, handler: pass.comput(entry.handler, after + uses(later) + uses(joins) + pass.uses(node.body)) };
  });
  return kept({ ...node, entries, body: pass.comput(node.body, after) });
};

const computCases: Cases<Comput, HoistComput> = {
  dup: (node) => () => kept(node),
  function: hoistFunction,
  force: hoistValueSlot,
  return: hoistValueSlot,
  drop: hoistValueSlot,
  abort: hoistValueSlot,
  assertComput: (node) => ({ pass, after }) => kept({ ...node, value: pass.comput(node.value, after) }),
  call: hoistCall,
  perform: hoistArguments,
  jump: hoistArguments,
  bundleAccess: (node) => ({ pass, after }) => kept({ ...node, bundle: pass.comput(node.bundle, after) }),
  bundle: (node) => (position) => {
    const values = afterEach(node.entries.map((entry) => entry.value), position, position.pass.comput);
    return kept({ ...node, entries: node.entries.map((entry, index) => ({ ...entry, value: values[index] ?? entry.value })) });
  },
  handler: hoistHandler,
  let: (node) => ({ pass, after }) => kept({ ...node, value: pass.comput(node.value, after + pass.uses(node.body)), body: pass.comput(node.body, after) }),
  match: hoistMatch,
  with: hoistWith,
};

const passFor = (name: string, { fresh, captured }: { readonly fresh: () => string; readonly captured: Captured }): Pass => {
  const pass: Pass = {
    name,
    fresh,
    uses: usesOf(name, captured),
    captures: (node) => captured(node).has(name),
    value: (node, after) => dispatch(node, valueCases)({ pass, after }),
    comput: (node, after) => bindCopies(name, dispatch(node, computCases)({ pass, after })),
  };
  return pass;
};

const freeNames = (expression: Term, globals: Readonly<ReadonlySet<string>>, bound: Readonly<ReadonlySet<string>> = new Set<string>()): Set<string> => new Set(scopeFreeNames(expression, { values: bound }).values.filter((name) => !globals.has(name)));

// A let is a computation, so copies made inside a value are bound by the nearest enclosing computation, before it runs.
const manage = (expression: Comput, names: readonly string[], fresh: () => string): Comput => {
  let result = expression;
  const captured = capturing();
  for (const name of names) {
    if (name !== "_") {
      const pass = passFor(name, { fresh, captured });
      result = pass.uses(result) === 0 ? sequenceDrop(result, name) : pass.comput(result, 0);
    }
  }
  return result;
};

type CopyLet = Extract<Comput, { kind: "let" }> & { readonly value: Extract<Comput, { kind: "dup" }> };
interface CopyRun { readonly run: readonly CopyLet[]; readonly rest: Comput }
const isCopyLet = (node: Comput): node is CopyLet => node.kind === "let" && node.value.kind === "dup";
// Locs in one declaration compare by place; those of two, as inlining brings together, by their anchors, for an order
// That does not hang on the lines between the declarations.
const compareAnchor = (left: string, right: string): number => Number(left > right) - Number(left < right);
const compareLoc = (left: Readonly<Loc>, right: Readonly<Loc>): number => compareAnchor(left.anchor ?? "", right.anchor ?? "") || left.line - right.line || left.column - right.column;

const splitRun = (node: CopyLet): CopyRun => {
  if (!isCopyLet(node.body)) {return { run: [node], rest: node.body };}
  const tail = splitRun(node.body);
  return { run: [node, ...tail.run], rest: tail.rest };
};

// Order each run by use site, the order its value slots evaluated the copies in before they were hoisted.
// A run where one copy copies another keeps its order.
const useSiteOrder = (run: readonly CopyLet[]): readonly CopyLet[] => {
  const copies = new Set(run.map((link) => link.name));
  const independent = run.every((link) => link.value.value.kind !== "name" || !copies.has(link.value.value.name));
  return independent ? run.toSorted((left, right) => compareLoc(left.loc, right.loc)) : run;
};

const orderedRun = (node: CopyLet, mapper: Mapper): Comput => {
  const { run, rest } = splitRun(node);
  let result = mapper.comput(computChild("body", rest));
  for (const link of useSiteOrder(run).toReversed()) {result = { ...link, body: result };}
  return result;
};

// The manage pass hoists one name's copies per pass, so a run of copies above one computation comes out grouped by name.
const orderCopies = (expression: Comput): Comput => {
  const mapper: Mapper = {
    value: ({ node }) => mapValueChildren(node, mapper),
    comput: ({ node }) => isCopyLet(node) ? orderedRun(node, mapper) : mapComputChildren(node, mapper),
  };
  return mapper.comput(computChild("body", expression));
};

export { freeNames, manage, orderCopies, sequenceDrop };

import type { Cases, Comput, Value } from "#src/syntax.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue, TypedWithEntry } from "#src/typing/typed.ts";
import { computChild, mapComputChildren, mapValueChildren, patternNames, withBodyOwns } from "#src/scope/traverse.ts";
import { freeNames, sequenceDrop } from "#src/lowering/dup-drop.ts";
import { handlersOf, joinsOf } from "#src/with-entries.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import { dispatch } from "#src/syntax.ts";
import { unreachable } from "#src/diagnostic.ts";

type Owed = Readonly<ReadonlyMap<Comput, readonly string[]>>;
type Globals = Readonly<ReadonlySet<string>>;
// The owned names still live at a point of the walk.
type Live = Readonly<ReadonlySet<string>>;
// A walk whose owings are held back until the caller settles them through a filter.
interface Held<Result> { readonly result: Result; readonly settle: (keepOnly: (live: Live) => Live) => void }
// One walk of a declaration: its globals, the recorder of what each node owes, and the two mutually recursive visits.
interface Ownership {
  readonly globals: Globals;
  readonly owe: (node: Comput, live: Live) => void;
  readonly hold: <Result>(walk: () => Result) => Held<Result>;
  readonly value: (node: Value, live: Live) => Live;
  readonly comput: (node: Comput, live: Live) => Live;
}
// The names live after a node runs, given the names live before it.
type Flow = (live: Live, ownership: Ownership) => Live;
type ValueOf<Kind extends Value["kind"]> = Extract<Value, { kind: Kind }>;
type ComputOf<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;
interface Closure { readonly body: Comput; readonly parameters: readonly string[] }

const owned = (names: readonly string[]): string[] => names.filter((name) => name !== "_");

const without = (live: Live, names: readonly string[]): Live => {
  const result = new Set(live);
  for (const name of names) {result.delete(name);}
  return result;
};

const valuesFlow = (items: readonly Value[], live: Live, ownership: Ownership): Live => {
  let after = live;
  for (const item of items) {after = ownership.value(item, after);}
  return after;
};

const computsFlow = (items: readonly Comput[], live: Live, ownership: Ownership): Live => {
  let after = live;
  for (const item of items) {after = ownership.comput(item, after);}
  return after;
};

const owing = (node: Comput, live: Live, ownership: Ownership): Live => {
  ownership.owe(node, live);
  return live;
};

// A closure takes what it captures out of the live names; its body is walked on its own.
const closureFlow = ({ body, parameters }: Closure): Flow => (live, ownership) => {
  const captures = [...freeNames(body, ownership.globals, new Set(parameters))].filter((name) => live.has(name));
  ownership.comput(body, new Set(owned([...parameters, ...captures])));
  return without(live, captures);
};

const keep = (): Flow => (live) => live;
const wrappedValue = (node: ValueOf<"roll" | "unroll" | "assertValue">): Flow => (live, ownership) => ownership.value(node.value, live);

const valueFlow: Cases<Value, Flow> = {
  name: (node) => (live) => without(live, [node.name]),
  tag: keep,
  tuple: (node) => (live, ownership) => valuesFlow(node.items, live, ownership),
  thunk: (node) => closureFlow({ body: node.body, parameters: [] }),
  roll: wrappedValue,
  unroll: wrappedValue,
  assertValue: wrappedValue,
};

const valueSlotFlow = (node: ComputOf<"return" | "drop">): Flow => (live, ownership) => ownership.value(node.value, live);

const letFlow = (node: ComputOf<"let">): Flow => (live, ownership) => {
  const valued = ownership.comput(node.value, live);
  if (node.name === "_") {return ownership.comput(node.body, valued);}
  return without(ownership.comput(node.body, new Set([...valued, node.name])), [node.name]);
};

// Every branch is walked; the first branch's live names continue after the match.
const matchFlow = (node: ComputOf<"match">): Flow => (live, ownership) => {
  const matched = ownership.value(node.value, live);
  const branches = node.cases.map((matchCase) => {
    const bound = owned(patternNames(matchCase.pattern));
    return without(ownership.comput(matchCase.body, new Set([...matched, ...bound])), bound);
  });
  return branches[0] ?? matched;
};

// Each with is keyed to the names it leaves owned outside its body.
// A join body is walked on its own parameters, like a function body.
const withFlow = (node: ComputOf<"with">): Flow => (live, ownership) => {
  // An abort while the handlers install lands at this with's own boundary, so it leaves the names outside the body to the with, like an abort inside the body.
  // Each owing there is held until the body's owned names are known, then keeps the names that came from outside only when the body owns them or a later handler consumes them.
  const installing = ownership.hold(() => computsFlow(handlersOf(node.entries).map(({ handler }) => handler), live, ownership));
  const handled = installing.result;
  const used = withBodyOwns(node, handled);
  installing.settle((owed) => new Set([...owed].filter((name) => !live.has(name) || used.includes(name) || !handled.has(name))));
  const outside = owing(node, without(handled, used), ownership);
  for (const join of joinsOf(node.entries)) {
    const parameters = owned(join.parameters.map(({ name }) => name));
    ownership.comput(join.joinBody, new Set(parameters));
  }
  ownership.comput(node.body, new Set(used));
  return outside;
};

const computFlow: Cases<Comput, Flow> = {
  function: (node) => closureFlow({ body: node.body, parameters: node.parameters.map(({ name }) => name) }),
  return: valueSlotFlow,
  drop: valueSlotFlow,
  assertComput: (node) => (live, ownership) => ownership.comput(node.value, live),
  dup: keep,
  force: (node) => (live, ownership) => owing(node, ownership.value(node.value, live), ownership),
  call: (node) => (live, ownership) => {
    const called = node.callee.kind === "name" ? live : ownership.comput(node.callee, live);
    return owing(node, valuesFlow(node.arguments, called, ownership), ownership);
  },
  perform: (node) => (live, ownership) => owing(node, valuesFlow(node.arguments, live, ownership), ownership),
  bundleAccess: (node) => (live, ownership) => ownership.comput(node.bundle, live),
  bundle: (node) => (live, ownership) => computsFlow(node.entries.map((entry) => entry.value), live, ownership),
  handler: (node) => (live, ownership) => computsFlow(node.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)), live, ownership),
  let: letFlow,
  match: matchFlow,
  jump: (node) => (live, ownership) => valuesFlow(node.arguments, live, ownership),
  with: withFlow,
  abort: (node) => (live, ownership) => {
    owing(node, ownership.value(node.value, live), ownership);
    return new Set<string>();
  },
};

// The owned names still live at each force, call, perform and abort, keyed by node, counting only names owned inside the innermost enclosing with body or function.
// A typed tree is read through its syntax shape.
const owedAt = (expression: Comput, names: readonly string[], globals: Globals): Owed => {
  const owed = new Map<Comput, readonly string[]>();
  const holds: (readonly [Comput, Live])[][] = [];
  const ownership: Ownership = {
    globals,
    owe: (node, live) => {
      const collector = holds.at(-1);
      if (collector === undefined) {owed.set(node, [...live]);} else {collector.push([node, live]);}
    },
    hold: <Result>(walk: () => Result): Held<Result> => {
      const held: (readonly [Comput, Live])[] = [];
      holds.push(held);
      const result = walk();
      holds.pop();
      const settle = (keepOnly: (live: Live) => Live): void => { for (const [node, live] of held) {ownership.owe(node, keepOnly(live));} };
      return { result, settle };
    },
    value: (node, live) => dispatch(node, valueFlow)(live, ownership),
    comput: (node, live) => dispatch(node, computFlow)(live, ownership),
  };
  ownership.comput(expression, new Set(owned(names)));
  return owed;
};

// One declaration's annotation: what each node owes, and the two mutually recursive rebuilds.
interface Annotation {
  readonly owed: Owed;
  readonly value: (child: TypedValue) => TypedValue;
  readonly comput: (child: TypedComput) => TypedComput;
}
type Annotate = (annotation: Annotation) => TypedComput;
type TypedOf<Kind extends TypedComput["kind"]> = Extract<TypedComput, { kind: Kind }>;

const annotateValue = (current: TypedValue, comput: (child: TypedComput) => TypedComput): TypedValue => {
  switch (current.kind) {
    case "name": case "tag": { return current; }
    case "tuple": { return { ...current, items: current.items.map((item) => annotateValue(item, comput)) }; }
    case "thunk": { return { ...current, body: comput(current.body) }; }
    case "roll": case "unroll": case "assertValue": { return { ...current, value: annotateValue(current.value, comput) }; }
    default: { return unreachable(current); }
  }
};

const abortOwed = (node: TypedOf<"force" | "call" | "perform">, owed: Owed): readonly string[] | undefined => node.mayAbort ? owed.get(node) : undefined;
const annotateValueSlot = (node: TypedOf<"return" | "dup" | "drop" | "abort">): Annotate => ({ value }) => ({ ...node, value: value(node.value) });

const annotateCases: Cases<TypedComput, Annotate> = {
  return: annotateValueSlot,
  dup: annotateValueSlot,
  drop: annotateValueSlot,
  abort: annotateValueSlot,
  force: (node) => ({ owed, value }) => ({ ...node, value: value(node.value), abortOwed: abortOwed(node, owed) }),
  assertComput: (node) => ({ comput }) => ({ ...node, value: comput(node.value) }),
  call: (node) => ({ owed, value, comput }) => {
    const callee = node.callee.kind === "name" ? node.callee : comput(node.callee);
    return { ...node, callee, arguments: node.arguments.map(value), abortOwed: abortOwed(node, owed) };
  },
  perform: (node) => ({ owed, value }) => ({ ...node, arguments: node.arguments.map(value), abortOwed: abortOwed(node, owed) }),
  jump: (node) => ({ value }) => ({ ...node, arguments: node.arguments.map(value) }),
  bundleAccess: (node) => ({ comput }) => ({ ...node, bundle: comput(node.bundle) }),
  bundle: (node) => ({ comput }) => ({ ...node, entries: node.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) }),
  handler: (node) => ({ comput }) => ({ ...node, capabilities: node.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) })) }),
  function: (node) => ({ comput }) => ({ ...node, body: comput(node.body) }),
  let: (node) => ({ comput }) => ({ ...node, value: comput(node.value), body: comput(node.body) }),
  match: (node) => ({ value, comput }) => ({ ...node, value: value(node.value), cases: node.cases.map((matchCase) => ({ ...matchCase, body: comput(matchCase.body) })) }),
  with: (node) => ({ owed, comput }) => ({
    ...node,
    entries: node.entries.map((entry): TypedWithEntry => entry.kind === "handlerEntry" ? { ...entry, handler: comput(entry.handler) } : { ...entry, joinBody: comput(entry.joinBody) }),
    body: comput(node.body),
    abortOwed: owed.get(node),
  }),
};

const annotateComput = (current: TypedComput, owed: Owed): TypedComput => {
  const annotation: Annotation = {
    owed,
    value: (child) => annotateValue(child, annotation.comput),
    comput: (child) => dispatch(child, annotateCases)(annotation),
  };
  return annotation.comput(current);
};

// Runs after the lowered program is re-checked, since only the check knows which calls may abort.
// One function with what each abort in it owes, given the program's globals, of which only those it names matter.
export const annotateFunction = (declaration: TypedFunctionDeclaration, globals: Globals): TypedFunctionDeclaration => {
  const owed = owedAt(declaration.body, declaration.parameters.map(({ name }) => name), globals);
  return { ...declaration, body: annotateComput(declaration.body, owed) };
};

export const annotateAbortOwed = (program: TypedProgram): TypedProgram => {
  const globals = new Set(program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  return { declarations: program.declarations.map((declaration) => (declaration.kind === "functionDeclaration" ? annotateFunction(declaration, globals) : declaration)) };
};

// Lowering drops every name still owned before an abort leaves the function.
export const dropBeforeAbort = (expression: Comput, names: readonly string[], globals: Globals): Comput => {
  const owed = owedAt(expression, names, globals);
  const mapper: Mapper = {
    value: ({ node }) => mapValueChildren(node, mapper),
    comput: ({ node }) => {
      const mapped = mapComputChildren(node, mapper);
      if (mapped.kind !== "abort") {return mapped;}
      let body: Comput = mapped;
      for (const name of (owed.get(node) ?? []).toReversed()) {body = sequenceDrop(body, name);}
      return body;
    },
  };
  return mapper.comput(computChild("body", expression));
};

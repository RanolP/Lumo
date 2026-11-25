import type { BundleEntry, Comput, Loc, MatchCase, Pattern, Value } from "#src/syntax.ts";
import { isValue } from "#src/syntax.ts";

type Sort = "value" | "computation";
type Slot =
  | "item" | "body" | "value" | "callee" | "argument"
  | "bundle" | "entry" | "case" | "joinBody" | "handler";
interface Binder { readonly name: string; readonly loc: Loc }
interface Binds { readonly values: readonly Binder[]; readonly capabilities: readonly Binder[]; readonly joins: readonly Binder[] }
interface ValueChild { readonly slot: Slot; readonly binds: Binds; readonly sort: "value"; readonly node: Value }
interface ComputChild { readonly slot: Slot; readonly binds: Binds; readonly sort: "computation"; readonly node: Comput }
type Child = ValueChild | ComputChild;
type Namespace = "value" | "capability" | "join";
interface Reference { readonly namespace: Namespace; readonly name: string }
interface Bound { readonly values?: Iterable<string>; readonly capabilities?: Iterable<string>; readonly joins?: Iterable<string> }
interface FreeNames { readonly values: string[]; readonly capabilities: string[]; readonly joins: string[] }

type Term = Value | Comput;
type Of<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;
// Each slot maps to its own sort, so a rebuilt node needs no runtime sort check.
interface Mapper {
  readonly value: (child: ValueChild) => Value;
  readonly comput: (child: ComputChild) => Comput;
  // The new names of the value binders a child introduces; the binders keep their names when absent.
  readonly rename?: (child: ComputChild) => readonly string[];
}
interface PatternState { index: number }
interface Scope { readonly values: ReadonlySet<string>; readonly capabilities: ReadonlySet<string>; readonly joins: ReadonlySet<string> }
interface ReferencesState { result: Reference[]; seen: Set<string> }

const noBinds = (): Binds => ({ values: [], capabilities: [], joins: [] });
const valueChild = (slot: Slot, node: Value): ValueChild => ({ slot, sort: "value", node, binds: noBinds() });
const computChild = (slot: Slot, node: Comput, binds: Binds = noBinds()): ComputChild => ({ slot, sort: "computation", node, binds });

const patternBinders = (pattern: Pattern): Binder[] => {
  if (pattern.kind === "capturePattern") {
    return [{ name: pattern.name, loc: pattern.loc }];
  }
  if (pattern.kind === "tuplePattern") {
    return pattern.items.flatMap((item) => patternBinders(item));
  }
  return [];
};

const renamePattern = (pattern: Pattern, names: readonly string[], state: PatternState): Pattern => {
  if (pattern.kind === "capturePattern") {
    const name = names[state.index];
    state.index += 1;
    return { ...pattern, name };
  }
  return pattern.kind === "tuplePattern" ? { ...pattern, items: pattern.items.map((item) => renamePattern(item, names, state)) } : pattern;
};

const patternTags = (pattern: Pattern): string[] => {
  if (pattern.kind === "tagPattern") {
    return [pattern.value];
  }
  return pattern.kind === "tuplePattern" ? pattern.items.flatMap((item) => patternTags(item)) : [];
};

const addBinders = (scope: ReadonlySet<string>, binders: readonly Binder[]): Set<string> => new Set([...scope, ...binders.map((binder) => binder.name)]);

const addReference = (state: ReferencesState, reference: Reference, scope: ReadonlySet<string>): void => {
  const key = `${reference.namespace}\u0000${reference.name}`;
  if (!scope.has(reference.name) && !state.seen.has(key)) {
    state.seen.add(key);
    state.result.push(reference);
  }
};

const functionBody = (node: Of<"function">): ComputChild => computChild("body", node.body, { values: node.parameters, capabilities: node.effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [{ name: effect.name, loc: effect.loc }] : []), joins: [] });
const letBody = (node: Of<"let">): ComputChild => computChild("body", node.body, { values: [{ name: node.name, loc: node.loc }], capabilities: [], joins: [] });
const caseBody = (matchCase: MatchCase): ComputChild => computChild("case", matchCase.body, { values: patternBinders(matchCase.pattern), capabilities: [], joins: [] });
const joinBodies = (node: Of<"join">): readonly [ComputChild, ComputChild] => [
  computChild("joinBody", node.joinBody, { values: node.parameters, capabilities: [], joins: [{ name: node.name, loc: node.loc }] }),
  computChild("body", node.body, { values: [], capabilities: [], joins: [{ name: node.name, loc: node.loc }] }),
];
const withBody = (node: Of<"with">): ComputChild => computChild("body", node.body, { values: [], capabilities: node.bindings.map((binding) => ({ name: binding.name, loc: binding.loc })), joins: [] });
const handlerEntries = (node: Of<"handler">): BundleEntry[] => node.capabilities.flatMap((capability) => capability.entries);

const valueChildren = (node: Value): Child[] => {
  switch (node.kind) {
    case "name": case "tag": { return []; }
    case "roll": case "unroll": case "assertValue": { return [valueChild("value", node.value)]; }
    case "tuple": { return node.items.map((item) => valueChild("item", item)); }
    case "thunk": { return [computChild("body", node.body)]; }
  }
};

const computChildren = (node: Comput): Child[] => {
  switch (node.kind) {
    case "force": case "return": case "dup": case "drop": case "abort": { return [valueChild("value", node.value)]; }
    case "assertComput": { return [computChild("value", node.value)]; }
    case "call": { return [node.callee.kind === "name" ? valueChild("callee", node.callee) : computChild("callee", node.callee), ...node.arguments.map((argument) => valueChild("argument", argument))]; }
    case "bundleAccess": { return [computChild("bundle", node.bundle)]; }
    case "bundle": { return node.entries.map((entry) => computChild("entry", entry.value)); }
    case "perform": case "jump": { return node.arguments.map((argument) => valueChild("argument", argument)); }
    case "function": { return [functionBody(node)]; }
    case "let": { return [computChild("value", node.value), letBody(node)]; }
    case "match": { return [valueChild("value", node.value), ...node.cases.map((matchCase) => caseBody(matchCase))]; }
    case "join": { return [...joinBodies(node)]; }
    case "handler": { return handlerEntries(node).map((entry) => computChild("entry", entry.value)); }
    case "with": { return [computChild("handler", node.handler), withBody(node)]; }
  }
};

// A caller holding a bare term learns its sort from the node's kind.
export const childrenOf = (node: Term): Child[] => isValue(node) ? valueChildren(node) : computChildren(node);

export const mapValueChildren = (node: Value, mapper: Mapper): Value => {
  switch (node.kind) {
    case "name": case "tag": { return node; }
    case "roll": case "unroll": case "assertValue": { return { ...node, value: mapper.value(valueChild("value", node.value)) }; }
    case "tuple": { return { ...node, items: node.items.map((item) => mapper.value(valueChild("item", item))) }; }
    case "thunk": { return { ...node, body: mapper.comput(computChild("body", node.body)) }; }
  }
};

export const mapComputChildren = (node: Comput, mapper: Mapper): Comput => {
  const value = (slot: Slot, child: Value): Value => mapper.value(valueChild(slot, child));
  const comput = (slot: Slot, child: Comput): Comput => mapper.comput(computChild(slot, child));
  const names = (child: ComputChild): readonly string[] => mapper.rename?.(child) ?? child.binds.values.map((binder) => binder.name);
  switch (node.kind) {
    case "force": case "return": case "dup": case "drop": case "abort": { return { ...node, value: value("value", node.value) }; }
    case "assertComput": { return { ...node, value: comput("value", node.value) }; }
    case "call": {
      // A global function name has no local binding for the mapper to rewrite.
      const callee = node.callee.kind === "name" ? node.callee : comput("callee", node.callee);
      return { ...node, callee, arguments: node.arguments.map((argument) => value("argument", argument)) };
    }
    case "bundleAccess": { return { ...node, bundle: comput("bundle", node.bundle) }; }
    case "bundle": { return { ...node, entries: node.entries.map((entry) => ({ ...entry, value: comput("entry", entry.value) })) }; }
    case "perform": case "jump": { return { ...node, arguments: node.arguments.map((argument) => value("argument", argument)) }; }
    case "function": {
      const body = functionBody(node);
      const renamed = names(body);
      return { ...node, parameters: node.parameters.map((parameter, index) => ({ ...parameter, name: renamed[index] })), body: mapper.comput(body) };
    }
    case "let": {
      const body = letBody(node);
      return { ...node, name: names(body)[0], value: comput("value", node.value), body: mapper.comput(body) };
    }
    case "match": {
      const matched = value("value", node.value);
      return { ...node, value: matched, cases: node.cases.map((matchCase) => {
        const body = caseBody(matchCase);
        return { ...matchCase, pattern: renamePattern(matchCase.pattern, names(body), { index: 0 }), body: mapper.comput(body) };
      }) };
    }
    case "join": {
      const [joinBody, body] = joinBodies(node);
      const renamed = names(joinBody);
      return { ...node, parameters: node.parameters.map((parameter, index) => ({ ...parameter, name: renamed[index] })), joinBody: mapper.comput(joinBody), body: mapper.comput(body) };
    }
    case "handler": { return { ...node, capabilities: node.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: comput("entry", entry.value) })) })) }; }
    case "with": { return { ...node, handler: comput("handler", node.handler), body: mapper.comput(withBody(node)) }; }
  }
};

export const tagsOf = (node: Term): string[] => {
  const directTags = (): string[] => {
    if (node.kind === "tag") { return [node.value]; }
    if (node.kind === "perform") { return [node.capability, node.tag]; }
    if (node.kind === "bundleAccess") { return [node.tag]; }
    return node.kind === "bundle" ? node.entries.map((entry) => entry.tag) : [];
  };
  const scopedTags = (): string[] => {
    if (node.kind === "handler") { return node.capabilities.flatMap((capability) => [capability.capability, ...capability.entries.map((entry) => entry.tag)]); }
    if (node.kind === "with") { return node.bindings.map((binding) => binding.capability); }
    return node.kind === "match" ? node.cases.flatMap((matchCase) => patternTags(matchCase.pattern)) : [];
  };
  const direct = directTags();
  return direct.length > 0 ? direct : scopedTags();
};

export const freeReferences = (expression: Term, bound: Bound = {}): Reference[] => {
  const state: ReferencesState = { result: [], seen: new Set() };
  const visit = (node: Term, scope: Scope): void => {
    if (node.kind === "name") {
      addReference(state, { namespace: "value", name: node.name }, scope.values);
    } else if (node.kind === "perform") {
      addReference(state, { namespace: "capability", name: node.capability }, scope.capabilities);
    } else if (node.kind === "jump") {
      addReference(state, { namespace: "join", name: node.name }, scope.joins);
    }
    for (const [index, current] of childrenOf(node).entries()) {
      visit(current.node, { values: addBinders(scope.values, current.binds.values), capabilities: addBinders(scope.capabilities, current.binds.capabilities), joins: addBinders(scope.joins, current.binds.joins) });
      // Capability arguments are written between the callee and the value arguments; keep that reference order.
      if (node.kind === "call" && index === 0) {
        for (const argument of node.capabilityArguments) {addReference(state, { namespace: "capability", name: argument.capability }, scope.capabilities);}
      }
    }
  };
  visit(expression, { values: new Set(bound.values), capabilities: new Set(bound.capabilities), joins: new Set(bound.joins) });
  return state.result;
};

export const freeNames = (expression: Term, bound?: Bound): FreeNames => {
  const result: FreeNames = { values: [], capabilities: [], joins: [] };
  for (const reference of freeReferences(expression, bound)) {
    if (reference.namespace === "value") {
      result.values.push(reference.name);
    } else if (reference.namespace === "capability") {
      result.capabilities.push(reference.name);
    } else {
      result.joins.push(reference.name);
    }
  }
  return result;
};

export const renameFreeValue = (expression: Comput, from: string, to: string): Comput => {
  const mapper: Mapper = {
    value: ({ node }) => {
      if (node.kind !== "name") {return mapValueChildren(node, mapper);}
      return node.name === from ? { ...node, name: to } : node;
    },
    comput: (child) => child.binds.values.some((binder) => binder.name === from) ? child.node : mapComputChildren(child.node, mapper),
  };
  return mapComputChildren(expression, mapper);
};

export { computChild };
export type { Binder, Binds, Bound, Child, ComputChild, FreeNames, Mapper, Namespace, Reference, Slot, Sort, ValueChild };
// An abort a with catches resumes after it, where the names its body does not reference are still needed.
// So the body owns only the live names it references; the rest stay with the with, dropped only when an abort passes through it.
export const withBodyOwns = (body: Comput, live: Iterable<string>): string[] => {
  const referenced = new Set(freeNames(body).values);
  return [...live].filter((name) => referenced.has(name));
};

export const patternNames = (pattern: Pattern): string[] => patternBinders(pattern).map((binder) => binder.name);

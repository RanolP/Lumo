import type { Comput, Loc, Pattern, Value } from "#src/syntax.ts";
import { expectComput, expectValue, isValue } from "#src/syntax.ts";

type Sort = "value" | "computation";
type Slot =
  | "item" | "body" | "value" | "callee" | "argument"
  | "bundle" | "entry" | "case" | "joinBody" | "handler";
interface Binder { readonly name: string; readonly loc: Loc }
interface Binds { readonly values: readonly Binder[]; readonly capabilities: readonly Binder[]; readonly joins: readonly Binder[] }
type Child = { readonly slot: Slot; readonly binds: Binds } & ({ readonly sort: "value"; readonly node: Value } | { readonly sort: "computation"; readonly node: Comput });
type Namespace = "value" | "capability" | "join";
interface Reference { readonly namespace: Namespace; readonly name: string }
interface Bound { readonly values?: Iterable<string>; readonly capabilities?: Iterable<string>; readonly joins?: Iterable<string> }
interface FreeNames { readonly values: string[]; readonly capabilities: string[]; readonly joins: string[] }

type Term = Value | Comput;
type SimpleTerm = Extract<Term, { kind: "name" | "tag" | "roll" | "unroll" | "force" | "return" | "dup" | "drop" | "assert" | "abort" }>;
type SequenceTerm = Extract<Term, { kind: "tuple" | "thunk" | "call" | "bundleAccess" | "bundle" | "perform" | "jump" }>;
type Mapper = (child: Child, index: number) => Term;
type Renamer = (child: Child, index: number) => readonly string[];
interface PatternState { index: number }
interface Scope { readonly values: ReadonlySet<string>; readonly capabilities: ReadonlySet<string>; readonly joins: ReadonlySet<string> }
interface ReferencesState { result: Reference[]; seen: Set<string> }

const noBinds = (): Binds => ({ values: [], capabilities: [], joins: [] });
const valueChild = (slot: Slot, node: Value): Child => ({ slot, sort: "value", node, binds: noBinds() });
const computChild = (slot: Slot, node: Comput): Child => ({ slot, sort: "computation", node, binds: noBinds() });
const termChild = (slot: Slot, node: Term): Child => isValue(node) ? valueChild(slot, node) : computChild(slot, node);
const boundChild = (slot: Slot, node: Comput, binds: Binds): Child => ({ slot, sort: "computation", node, binds });

const isSimple = (node: Term): node is SimpleTerm => node.kind === "name" || node.kind === "tag" || node.kind === "roll" || node.kind === "unroll" || node.kind === "force" || node.kind === "return" || node.kind === "dup" || node.kind === "drop" || node.kind === "assert" || node.kind === "abort";
const isSequence = (node: Term): node is SequenceTerm => node.kind === "tuple" || node.kind === "thunk" || node.kind === "call" || node.kind === "bundleAccess" || node.kind === "bundle" || node.kind === "perform" || node.kind === "jump";

const unreachable = (value: never): never => { throw new Error(`unreachable expression: ${String(value)}`); };

const patternBinders = (pattern: Pattern): Binder[] => {
  if (pattern.kind === "capturePattern") {
    return [{ name: pattern.name, loc: pattern.loc }];
  }
  if (pattern.kind === "tuplePattern") {
    return pattern.items.flatMap((item) => patternBinders(item));
  }
  return [];
};

const simpleChildren = (node: SimpleTerm): Child[] => {
  if (node.kind === "name" || node.kind === "tag") {return [];}
  return node.kind === "assert" ? [termChild("value", node.value)] : [valueChild("value", node.value)];
};

const renamePattern = (pattern: Pattern, names: readonly string[], state: PatternState): Pattern => {
  if (pattern.kind === "capturePattern") {
    const name = names[state.index];
    state.index += 1;
    return { ...pattern, name };
  }
  return pattern.kind === "tuplePattern" ? { ...pattern, items: pattern.items.map((item) => renamePattern(item, names, state)) } : pattern;
};

const simpleMapped = (node: SimpleTerm, mapped: readonly Term[]): Term => {
  if (node.kind === "name" || node.kind === "tag") {return node;}
  if (node.kind === "assert") {return isValue(node) ? { ...node, value: expectValue(mapped[0]) } : { ...node, value: expectComput(mapped[0]) };}
  return { ...node, value: expectValue(mapped[0]) };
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

export const childrenOf = (node: Term): Child[] => {
  if (isSimple(node)) {
    return simpleChildren(node);
  }
  if (isSequence(node)) {
    const sequenceChildren = (): Child[] => {
      switch (node.kind) {
        case "tuple": { return node.items.map((item) => valueChild("item", item)); }
        case "thunk": { return [computChild("body", node.body)]; }
        case "call": { return [termChild("callee", node.callee), ...node.arguments.map((argument) => valueChild("argument", argument))]; }
        case "bundleAccess": { return [computChild("bundle", node.bundle)]; }
        case "bundle": { return node.entries.map((entry) => computChild("entry", entry.value)); }
        case "perform": { return node.arguments.map((argument) => valueChild("argument", argument)); }
        case "jump": { return node.arguments.map((argument) => valueChild("argument", argument)); }
        default: { return unreachable(node); }
      }
    };
    return sequenceChildren();
  }
  const scopedChildren = (): Child[] => {
    switch (node.kind) {
      case "function": { return [boundChild("body", node.body, { values: node.parameters, capabilities: node.effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [{ name: effect.name, loc: effect.loc }] : []), joins: [] })]; }
      case "let": { return [computChild("value", node.value), boundChild("body", node.body, { values: [{ name: node.name, loc: node.loc }], capabilities: [], joins: [] })]; }
      case "match": { return [valueChild("value", node.value), ...node.cases.map((matchCase) => boundChild("case", matchCase.body, { values: patternBinders(matchCase.pattern), capabilities: [], joins: [] }))]; }
      case "join": { return [boundChild("joinBody", node.joinBody, { values: node.parameters, capabilities: [], joins: [{ name: node.name, loc: node.loc }] }), boundChild("body", node.body, { values: [], capabilities: [], joins: [{ name: node.name, loc: node.loc }] })]; }
      case "handler": { return node.capabilities.flatMap((capability) => capability.entries.map((entry) => computChild("entry", entry.value))); }
      case "with": { return [computChild("handler", node.handler), boundChild("body", node.body, { values: [], capabilities: node.bindings.map((binding) => ({ name: binding.name, loc: binding.loc })), joins: [] })]; }
      default: { return unreachable(node); }
    }
  };
  return scopedChildren();
};

export const mapChildren = (node: Term, mapper: Mapper, renameValues?: Renamer): Term => {
  const children = childrenOf(node);
  const mapped = children.map((current, index) => mapper(current, index));
  if (isSimple(node)) {
    return simpleMapped(node, mapped);
  }
  const renamed = children.map((current, index) => renameValues?.(current, index) ?? current.binds.values.map((binder) => binder.name));
  if (isSequence(node)) {
    const mapSequence = (): Term => {
      switch (node.kind) {
        case "tuple": { return { ...node, items: mapped.map((item) => expectValue(item)) }; }
        case "thunk": { return { ...node, body: expectComput(mapped[0]) }; }
        case "call": {
          return { ...node, callee: mapped[0] ?? node.callee, arguments: mapped.slice(1).map((argument) => expectValue(argument)) };
        }
        case "bundleAccess": { return { ...node, bundle: expectComput(mapped[0]) }; }
        case "bundle": { return { ...node, entries: node.entries.map((entry, index) => ({ ...entry, value: expectComput(mapped[index]) })) }; }
        case "perform": { return { ...node, arguments: mapped.map((argument) => expectValue(argument)) }; }
        case "jump": { return { ...node, arguments: mapped.map((argument) => expectValue(argument)) }; }
        default: { return unreachable(node); }
      }
    };
    return mapSequence();
  }
  const mapScoped = (): Term => {
    switch (node.kind) {
      case "function": { return { ...node, parameters: node.parameters.map((parameter, index) => ({ ...parameter, name: renamed[0][index] })), body: expectComput(mapped[0]) }; }
      case "let": { return { ...node, name: renamed[1][0], value: expectComput(mapped[0]), body: expectComput(mapped[1]) }; }
      case "match": { return { ...node, value: expectValue(mapped[0]), cases: node.cases.map((matchCase, index) => ({ ...matchCase, pattern: renamePattern(matchCase.pattern, renamed[index + 1], { index: 0 }), body: expectComput(mapped[index + 1]) })) }; }
      case "join": { return { ...node, parameters: node.parameters.map((parameter, index) => ({ ...parameter, name: renamed[0][index] })), joinBody: expectComput(mapped[0]), body: expectComput(mapped[1]) }; }
      case "handler": {
        let index = 0;
        return { ...node, capabilities: node.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => { const value = expectComput(mapped[index]); index += 1; return { ...entry, value }; }) })) };
      }
      case "with": { return { ...node, handler: expectComput(mapped[0]), body: expectComput(mapped[1]) }; }
      default: { return unreachable(node); }
    }
  };
  return mapScoped();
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
  const visit = (node: Term): Term => {
    if (node.kind === "name") {
      return node.name === from ? { ...node, name: to } : node;
    }
    return mapChildren(node, (current) => current.binds.values.some((binder) => binder.name === from) ? current.node : visit(current.node));
  };
  return expectComput(visit(expression));
};

export type { Binder, Binds, Bound, Child, FreeNames, Namespace, Reference, Slot, Sort };
export const patternNames = (pattern: Pattern): string[] => patternBinders(pattern).map((binder) => binder.name);

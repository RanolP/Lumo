import type { BundleEntry, CapabilityInstance, Cases, Comput, Loc, MatchCase, Pattern, Type, Value, WithEntry } from "#src/syntax.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { unreachable } from "#src/diagnostic.ts";
import { writtenId } from "#src/effects/variables.ts";

type Sort = "value" | "computation";
type Slot =
  | "item" | "body" | "value" | "callee" | "argument"
  | "bundle" | "entry" | "case" | "joinBody" | "handler";
interface Binder { readonly name: string; readonly loc: Loc }
// A capability variable a binder binds, by its number (writtenId), as a cap-name variable is named by its instance.
interface CapabilityBinder { readonly id: number; readonly loc: Loc }
interface Binds { readonly values: readonly Binder[]; readonly capabilities: readonly CapabilityBinder[]; readonly joins: readonly Binder[] }
interface ValueChild { readonly slot: Slot; readonly binds: Binds; readonly sort: "value"; readonly node: Value }
interface ComputChild { readonly slot: Slot; readonly binds: Binds; readonly sort: "computation"; readonly node: Comput }
type Child = ValueChild | ComputChild;
type Namespace = "value" | "capability" | "join";
// A value or join reference names its binder; a capability reference carries the variable it names and its number.
type Reference =
  | { readonly namespace: Exclude<Namespace, "capability">; readonly name: string }
  | { readonly namespace: "capability"; readonly id: number; readonly capture: CapabilityInstance };
// A name collection a caller already holds, as a list or a set.
type Names = readonly string[] | Readonly<ReadonlySet<string>>;
interface Bound { readonly values?: Names; readonly capabilities?: readonly number[] | Readonly<ReadonlySet<number>>; readonly joins?: Names }
interface FreeNames { readonly values: string[]; readonly capabilities: CapabilityInstance[]; readonly joins: string[] }

type Term = Value | Comput;
type Of<Kind extends Comput["kind"]> = Extract<Comput, { kind: Kind }>;
// Each slot maps to its own sort, so a rebuilt node needs no runtime sort check.
interface Mapper {
  readonly value: (child: ValueChild) => Value;
  readonly comput: (child: ComputChild) => Comput;
  // The new names of the value binders a child introduces; the binders keep their names when absent.
  readonly rename?: (child: ComputChild) => readonly string[];
  // A type the node writes, whose captures may name values: those in scope at the node, and, `inside` a child, the
  // First `visible` binders of that child, as a parameter's type names the parameters before it. Kept when absent.
  readonly type?: (type: Type, inside?: TypeSite) => Type;
}
interface TypeSite { readonly child: ComputChild; readonly visible: number }
interface Scope { readonly values: Readonly<ReadonlySet<string>>; readonly capabilities: Readonly<ReadonlySet<number>>; readonly joins: Readonly<ReadonlySet<string>> }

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

const bindersBefore = (items: readonly Pattern[], index: number): number => items.slice(0, index).reduce((total, item) => total + patternBinders(item).length, 0);

// The names are the new names of the pattern's binders, in binder order; each tuple item takes the slice after its earlier siblings' binders.
const renamePattern = (pattern: Pattern, names: readonly string[]): Pattern => {
  if (pattern.kind === "capturePattern") {
    return { ...pattern, name: names[0] };
  }
  return pattern.kind === "tuplePattern" ? { ...pattern, items: pattern.items.map((item, index) => renamePattern(item, names.slice(bindersBefore(pattern.items, index)))) } : pattern;
};

const patternTags = (pattern: Pattern): string[] => {
  if (pattern.kind === "tagPattern") {
    return [pattern.value];
  }
  return pattern.kind === "tuplePattern" ? pattern.items.flatMap((item) => patternTags(item)) : [];
};

const addBinders = (scope: Readonly<ReadonlySet<string>>, binders: readonly Binder[]): Set<string> => new Set([...scope, ...binders.map((binder) => binder.name)]);

const addCapabilityBinders = (scope: Readonly<ReadonlySet<number>>, binders: readonly CapabilityBinder[]): Set<number> => new Set([...scope, ...binders.map((binder) => binder.id)]);

// A capability variable a binder or reference names, as captures name it.
const capabilityBinder = (variable: CapabilityInstance): CapabilityBinder => ({ id: writtenId(variable), loc: variable.loc });
const capabilityReference = (variable: CapabilityInstance): Reference => ({ namespace: "capability", id: writtenId(variable), capture: variable });

// A requirement binds its name, an unnamed one its instance (ltir.typ: `{Log}` is `{Log: Log}`).
const functionBody = (node: Of<"function">): ComputChild => computChild("body", node.body, { values: node.parameters, capabilities: node.effects.map((effect) => capabilityBinder(effect.name === undefined ? effect : { capability: effect.name, loc: effect.loc })), joins: [] });
const letBody = (node: Of<"let">): ComputChild => computChild("body", node.body, { values: [{ name: node.name, loc: node.loc }], capabilities: [], joins: [] });
const caseBody = (matchCase: MatchCase): ComputChild => computChild("case", matchCase.body, { values: patternBinders(matchCase.pattern), capabilities: [], joins: [] });
// Every binding of a with block sees the caps and joins of the whole block, so its children share those binders; a join body also binds its parameters.
const withChildren = (node: Of<"with">): ComputChild[] => {
  const capabilities = node.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => capabilityBinder({ capability: binding.name, loc: binding.loc })) : []);
  const joins = node.entries.flatMap((entry) => entry.kind === "joinEntry" ? [{ name: entry.name, loc: entry.loc }] : []);
  const entries = node.entries.map((entry) => entry.kind === "handlerEntry"
    ? computChild("handler", entry.handler, { values: [], capabilities, joins })
    : computChild("joinBody", entry.joinBody, { values: entry.parameters, capabilities, joins }));
  return [...entries, computChild("body", node.body, { values: [], capabilities, joins })];
};
const handlerEntries = (node: Of<"handler">): BundleEntry[] => node.capabilities.flatMap((capability) => capability.entries);

const valueChildren = (node: Value): Child[] => {
  switch (node.kind) {
    case "name": case "tag": { return []; }
    case "roll": case "unroll": case "assertValue": { return [valueChild("value", node.value)]; }
    case "tuple": { return node.items.map((item) => valueChild("item", item)); }
    case "thunk": { return [computChild("body", node.body)]; }
    default: { return unreachable(node); }
  }
};

const valueSlot = (node: Of<"force" | "return" | "dup" | "drop" | "abort">): Child[] => [valueChild("value", node.value)];
const argumentSlots = (node: Of<"perform" | "jump">): Child[] => node.arguments.map((argument) => valueChild("argument", argument));

const computChildCases: Cases<Comput, Child[]> = {
  force: valueSlot,
  return: valueSlot,
  dup: valueSlot,
  drop: valueSlot,
  abort: valueSlot,
  assertComput: (node) => [computChild("value", node.value)],
  call: (node) => [node.callee.kind === "name" ? valueChild("callee", node.callee) : computChild("callee", node.callee), ...node.arguments.map((argument) => valueChild("argument", argument))],
  bundleAccess: (node) => [computChild("bundle", node.bundle)],
  bundle: (node) => node.entries.map((entry) => computChild("entry", entry.value)),
  perform: argumentSlots,
  jump: argumentSlots,
  function: (node) => [functionBody(node)],
  let: (node) => [computChild("value", node.value), letBody(node)],
  match: (node) => [valueChild("value", node.value), ...node.cases.map((matchCase) => caseBody(matchCase))],
  handler: (node) => handlerEntries(node).map((entry) => computChild("entry", entry.value)),
  with: withChildren,
};

// A caller holding a bare term learns its sort from the node's kind.
const childrenOf = (node: Term): Child[] => isValue(node) ? valueChildren(node) : dispatch(node, computChildCases);

// The references the scope does not bind, each looked up in the binders of its namespace.
const unbound = (references: readonly Reference[], scope: Scope): Reference[] => references.filter((reference) => {
  if (reference.namespace === "capability") {return !scope.capabilities.has(reference.id);}
  return !(reference.namespace === "value" ? scope.values : scope.joins).has(reference.name);
});

// The references a node makes itself, before those of its children.
const ownReferences = (node: Term, scope: Scope): Reference[] => {
  // An elaborated cell-building term uses the Alloc its cell is built from.
  if ("allocator" in node && node.allocator !== undefined) {return unbound([capabilityReference({ capability: "Alloc", loc: node.loc })], scope);}
  if (node.kind === "name") {return unbound([{ namespace: "value", name: node.name }], scope);}
  if (node.kind === "perform") {return unbound([capabilityReference(effectInstance(node, node.loc)), ...(node.capabilityArguments ?? []).map((argument) => capabilityReference(argument.variable))], scope);}
  return node.kind === "jump" ? unbound([{ namespace: "join", name: node.name }], scope) : [];
};

// Capability arguments are written between the callee and the value arguments; keep that reference order.
const afterChild = (node: Term, index: number, scope: Scope): Reference[] =>
  node.kind === "call" && index === 0 ? unbound(node.capabilityArguments.map((argument) => capabilityReference(argument.variable)), scope) : [];

const nestedScope = (scope: Scope, binds: Binds): Scope => ({ values: addBinders(scope.values, binds.values), capabilities: addCapabilityBinders(scope.capabilities, binds.capabilities), joins: addBinders(scope.joins, binds.joins) });

// Every unbound reference in source order, repeats included.
const referencesIn = (node: Term, scope: Scope): Reference[] => [
  ...ownReferences(node, scope),
  ...childrenOf(node).flatMap((child, index) => [referencesIn(child.node, nestedScope(scope, child.binds)), afterChild(node, index, scope)]).flat(),
];


type MapComput = (mapper: Mapper) => Comput;
const mapValue = (mapper: Mapper, slot: Slot, child: Value): Value => mapper.value(valueChild(slot, child));
const mapComput = (mapper: Mapper, slot: Slot, child: Comput): Comput => mapper.comput(computChild(slot, child));
const binderNames = (mapper: Mapper, child: ComputChild): readonly string[] => mapper.rename?.(child) ?? child.binds.values.map((binder) => binder.name);
const mapValueSlot = (node: Of<"force" | "return" | "dup" | "drop" | "abort">): MapComput => (mapper) => ({ ...node, value: mapValue(mapper, "value", node.value) });
const mapArguments = (node: Of<"perform" | "jump">): MapComput => (mapper) => ({ ...node, arguments: node.arguments.map((argument) => mapValue(mapper, "argument", argument)) });
const mapType = (mapper: Mapper, type: Type, inside?: TypeSite): Type => mapper.type === undefined ? type : mapper.type(type, inside);
const mapTypes = (mapper: Mapper, types: readonly Type[]): readonly Type[] => mapper.type === undefined ? types : types.map((type) => mapType(mapper, type));
// Parameters are binders of the child, each type naming the ones before it.
const mapParameters = <Parameter extends { readonly name: string; readonly type: Type }>(parameters: readonly Parameter[], child: ComputChild, scene: { readonly mapper: Mapper; readonly renamed: readonly string[] }): Parameter[] =>
  parameters.map((parameter, index) => ({ ...parameter, name: scene.renamed[index], type: mapType(scene.mapper, parameter.type, { child, visible: index }) }));

const mapComputCases: Cases<Comput, MapComput> = {
  force: mapValueSlot,
  return: mapValueSlot,
  dup: mapValueSlot,
  drop: mapValueSlot,
  abort: mapValueSlot,
  assertComput: (node) => (mapper) => ({ ...node, type: mapType(mapper, node.type), value: mapComput(mapper, "value", node.value) }),
  call: (node) => (mapper) => {
    // A global function name has no local binding for the mapper to rewrite.
    const callee = node.callee.kind === "name" ? node.callee : mapComput(mapper, "callee", node.callee);
    return { ...node, callee, typeArguments: mapTypes(mapper, node.typeArguments), arguments: node.arguments.map((argument) => mapValue(mapper, "argument", argument)) };
  },
  bundleAccess: (node) => (mapper) => ({ ...node, bundle: mapComput(mapper, "bundle", node.bundle) }),
  bundle: (node) => (mapper) => ({ ...node, entries: node.entries.map((entry) => ({ ...entry, value: mapComput(mapper, "entry", entry.value) })) }),
  perform: (node) => (mapper) => ({ ...mapArguments(node)(mapper), ...node.args === undefined ? {} : { args: mapTypes(mapper, node.args) } }),
  jump: mapArguments,
  function: (node) => (mapper) => {
    const body = functionBody(node);
    const parameters = mapParameters(node.parameters, body, { mapper, renamed: binderNames(mapper, body) });
    return { ...node, parameters, result: mapType(mapper, node.result, { child: body, visible: node.parameters.length }), body: mapper.comput(body) };
  },
  let: (node) => (mapper) => {
    const body = letBody(node);
    return { ...node, name: binderNames(mapper, body)[0], value: mapComput(mapper, "value", node.value), body: mapper.comput(body) };
  },
  match: (node) => (mapper) => {
    const matched = mapValue(mapper, "value", node.value);
    return { ...node, value: matched, cases: node.cases.map((matchCase) => {
      const body = caseBody(matchCase);
      return { ...matchCase, pattern: renamePattern(matchCase.pattern, binderNames(mapper, body)), body: mapper.comput(body) };
    }) };
  },
  handler: (node) => (mapper) => ({ ...node, result: mapType(mapper, node.result), capabilities: node.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: mapComput(mapper, "entry", entry.value) })) })) }),
  with: (node) => (mapper) => {
    const children = withChildren(node);
    const entries = node.entries.map((entry, index): WithEntry => {
      const child = children[index];
      if (entry.kind === "handlerEntry") {return { ...entry, handler: mapper.comput(child) };}
      return { ...entry, parameters: mapParameters(entry.parameters, child, { mapper, renamed: binderNames(mapper, child) }), joinBody: mapper.comput(child) };
    });
    return { ...node, entries, body: mapper.comput(children[node.entries.length]) };
  },
};

const namesIn = (references: readonly Reference[], namespace: Exclude<Namespace, "capability">): string[] => references.flatMap((reference) => reference.namespace === namespace ? [reference.name] : []);

// Each reference at its first occurrence: a value or join by its name, a capability by its number.
const firstReferences = (references: readonly Reference[]): Reference[] => {
  const seen = { value: new Set<string>(), join: new Set<string>(), capability: new Set<number>() };
  return references.filter((reference) => {
    if (reference.namespace === "capability") {
      if (seen.capability.has(reference.id)) {return false;}
      seen.capability.add(reference.id);
      return true;
    }
    const names = seen[reference.namespace];
    if (names.has(reference.name)) {return false;}
    names.add(reference.name);
    return true;
  });
};

export const mapValueChildren = (node: Value, mapper: Mapper): Value => {
  switch (node.kind) {
    case "name": case "tag": { return node; }
    case "roll": case "unroll": { return { ...node, value: mapper.value(valueChild("value", node.value)) }; }
    case "assertValue": { return { ...node, type: mapType(mapper, node.type), value: mapper.value(valueChild("value", node.value)) }; }
    case "tuple": { return { ...node, items: node.items.map((item) => mapper.value(valueChild("item", item))) }; }
    case "thunk": { return { ...node, body: mapper.comput(computChild("body", node.body)) }; }
    default: { return unreachable(node); }
  }
};

export const mapComputChildren = (node: Comput, mapper: Mapper): Comput => dispatch(node, mapComputCases)(mapper);

export const tagsOf = (node: Term): string[] => {
  const directTags = (): string[] => {
    if (node.kind === "tag") { return [node.value]; }
    if (node.kind === "perform") { return [node.tag]; }
    if (node.kind === "bundleAccess") { return [node.tag]; }
    return node.kind === "bundle" ? node.entries.map((entry) => entry.tag) : [];
  };
  const scopedTags = (): string[] => {
    if (node.kind === "handler") { return node.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.tag)); }
    return node.kind === "match" ? node.cases.flatMap((matchCase) => patternTags(matchCase.pattern)) : [];
  };
  const direct = directTags();
  return direct.length > 0 ? direct : scopedTags();
};

// Each free reference where it first occurs.
export const freeReferences = (expression: Term, bound: Bound = {}): Reference[] => firstReferences(referencesIn(expression, { values: new Set(bound.values), capabilities: new Set(bound.capabilities), joins: new Set(bound.joins) }));

export const freeNames = (expression: Term, bound?: Bound): FreeNames => {
  const references = freeReferences(expression, bound);
  return { values: namesIn(references, "value"), capabilities: references.flatMap((reference) => reference.namespace === "capability" ? [reference.capture] : []), joins: namesIn(references, "join") };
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

export { childrenOf, computChild };
export type { Binder, Binds, Bound, CapabilityBinder, Child, ComputChild, FreeNames, Mapper, Namespace, Reference, Slot, Sort, TypeSite, ValueChild };
// An abort a with catches resumes after it, where the names its body does not consume are still needed.
// So the body owns only the live names it consumes, which is any reference but a dup's; the rest stay with the with,
// Dropped only when an abort passes through it.
export const withBodyOwns = (node: Of<"with">, live: Names): string[] => {
  // The body with no dup naming its operand, since a dup copies a name and leaves it owned where it was.
  const withoutDupOperands: Mapper = {
    value: ({ node: value }) => mapValueChildren(value, withoutDupOperands),
    comput: ({ node: comput }) => comput.kind === "dup" ? { ...comput, value: { kind: "tag", value: "", loc: comput.loc } } : mapComputChildren(comput, withoutDupOperands),
  };
  const referenced = new Set<string>();
  for (const child of withChildren(node).filter(({ slot }) => slot !== "handler")) {
    const bound = { values: child.binds.values.map(({ name }) => name), capabilities: child.binds.capabilities.map(({ id }) => id), joins: child.binds.joins.map(({ name }) => name) };
    for (const name of freeNames(withoutDupOperands.comput(child), bound).values) {referenced.add(name);}
  }
  return [...live].filter((name) => referenced.has(name));
};

export const patternNames = (pattern: Pattern): string[] => patternBinders(pattern).map((binder) => binder.name);

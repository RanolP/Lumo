import type { AppliedId, EGraph, Language, NodeVisitor, Slot } from "#src/egraph/egraph.ts";
import type { CapabilityArgument, Cases, Comput, Loc, Pattern, Type, Value } from "#src/syntax.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { describeCapability } from "#src/types/describe.ts";
import { withoutCaptures } from "#src/types/normalize.ts";

// LMIR as a slotted e-graph language (ltir.typ, 최적화). Local values, joins and named capability variables are slots, so
// Binders scope them and rewrites never capture them. An unnamed capability resolves by its written form in the scope
// The term runs in, so it stays data, and a rule that moves a term checks the scopes it moves the term across.
type Part =
  | { readonly kind: "slot"; readonly slot: Slot }
  | { readonly kind: "child"; readonly child: AppliedId }
  | { readonly kind: "bind"; readonly slot: Slot; readonly body: readonly Part[] };

type Term = Value | Comput;

interface OptNode {
  // Every field that is neither a slot nor a child, without source locations, so equal terms share a node.
  readonly key: string;
  // The source term; its children, binder names and slotted references are rebuilt from the parts.
  readonly source: Term;
  // The source names of the binders in binding order, which the rebuilt program keeps where it can.
  readonly hints: readonly string[];
  // For a call its capability arguments, for a perform the performed capability then its capability arguments: whether each is a slot.
  readonly slotted: readonly boolean[];
  readonly parts: readonly Part[];
}

const visitParts = (parts: readonly Part[], visitor: Readonly<NodeVisitor>): readonly Part[] => parts.map((part): Part => {
  if (part.kind === "slot") { return { kind: "slot", slot: visitor.slot(part.slot) }; }
  if (part.kind === "child") { return { kind: "child", child: visitor.child(part.child) }; }
  return visitor.bind(part.slot, (renamed) => ({ kind: "bind", slot: renamed, body: visitParts(part.body, visitor) }));
});

const language: Language<OptNode> = {
  kind: (node) => node.source.kind,
  dataKey: (node) => node.key,
  visit: (node, visitor) => ({ ...node, parts: visitParts(node.parts, visitor) }),
};

type OptGraph = EGraph<OptNode>;

const withoutLocations = (key: string, value: unknown): unknown => key === "loc" ? undefined : value;

const slotPart = (slot: Slot): Part => ({ kind: "slot", slot });
const childPart = (child: AppliedId): Part => ({ kind: "child", child });
const bindAround = (slots: readonly Slot[], body: readonly Part[]): readonly Part[] => {
  let inner = body;
  for (const slot of slots.toReversed()) { inner = [{ kind: "bind", slot, body: inner }]; }
  return inner;
};

const nowhere: Loc = { line: 0, column: 0 };

// The written form an unnamed capability resolves by, which is also the name its evidence goes by (ltir.typ:75). Captures
// Are not part of it, as a call hands them (typing/call-capabilities.ts), so a substituted `T at {Alloc}` finds its evidence.
const writtenForm = (capability: string, args: readonly Type[] | undefined): string => describeCapability(args === undefined ? { capability, loc: nowhere } : { capability, args: args.map((argument) => withoutCaptures(argument)), loc: nowhere });

// The capability a written form names, without its type arguments.
const capabilityHead = (written: string): string => written.split("[")[0] ?? written;

const patternCaptures = (pattern: Pattern): readonly string[] => {
  if (pattern.kind === "capturePattern") { return [pattern.name]; }
  return pattern.kind === "tuplePattern" ? pattern.items.flatMap((item) => patternCaptures(item)) : [];
};

// The pattern with its captures renamed in capture order.
const renamePattern = (pattern: Pattern, names: readonly string[]): Pattern => {
  let next = 0;
  const rename = (inner: Pattern): Pattern => {
    if (inner.kind === "capturePattern") {
      const name = names.at(next) ?? "";
      next += 1;
      return { ...inner, name };
    }
    return inner.kind === "tuplePattern" ? { ...inner, items: inner.items.map((item) => rename(item)) } : inner;
  };
  return rename(pattern);
};

const argumentData = (argument: CapabilityArgument, slotted: boolean): unknown => slotted ? [argument.name] : [argument.name, argument.capability];

const noData = (): unknown => [];
const noDupDrop = (): never => { throw new Error("internal error: LMIR has no dup or drop"); };

const callData = (source: Extract<Comput, { readonly kind: "call" }>, slotted: readonly boolean[]): unknown => {
  const callee = source.callee.kind === "name" && slotted.at(source.capabilityArguments.length) !== true ? source.callee.name : undefined;
  return [callee, source.typeArguments, source.capabilityArguments.map((argument, index) => argumentData(argument, slotted.at(index) === true))];
};

const performData = (source: Extract<Comput, { readonly kind: "perform" }>, slotted: readonly boolean[]): unknown => {
  const performed = slotted.at(0) === true ? undefined : [source.capability, source.args];
  return [performed, source.tag, (source.capabilityArguments ?? []).map((argument, index) => argumentData(argument, slotted.at(index + 1) === true)), source.capabilityArguments === undefined];
};

// The fields of a node that are neither slots nor children.
const nodeData: Cases<Term, (slotted: readonly boolean[]) => unknown> = {
  name: (source) => (slotted) => slotted.length > 0 ? [] : [source.name],
  tag: (source) => () => [source.value],
  bundleAccess: (source) => () => [source.tag],
  assertValue: (source) => () => [source.type],
  assertComput: (source) => () => [source.type],
  call: (source) => (slotted) => callData(source, slotted),
  bundle: (source) => () => source.entries.map((entry) => entry.tag),
  function: (source) => (slotted) => [source.aborts, source.typeParameters, source.effects.map((effect) => [effect.capability, effect.args, effect.name === undefined]), source.parameters.map((parameter) => parameter.type), source.result, slotted],
  perform: (source) => (slotted) => performData(source, slotted),
  match: (source) => () => source.cases.map((matchCase) => renamePattern(matchCase.pattern, [])),
  handler: (source) => () => [source.result, source.capabilities.map((capability) => [capability.capability, capability.args, capability.entries.map((entry) => entry.tag)])],
  with: (source) => () => source.entries.map((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => [binding.capability, binding.args]) : entry.parameters.map((parameter) => parameter.type)),
  tuple: () => noData,
  thunk: () => noData,
  roll: () => noData,
  unroll: () => noData,
  force: () => noData,
  return: () => noData,
  abort: () => noData,
  let: () => noData,
  jump: () => noData,
  dup: noDupDrop,
  drop: noDupDrop,
};

const dataOf = (source: Term, slotted: readonly boolean[]): unknown => isValue(source) ? dispatch<Value, Value["kind"], (slotted: readonly boolean[]) => unknown>(source, nodeData)(slotted) : dispatch<Comput, Comput["kind"], (slotted: readonly boolean[]) => unknown>(source, nodeData)(slotted);

const optNode = (source: Term, parts: readonly Part[], scene: { readonly hints?: readonly string[]; readonly slotted?: readonly boolean[] } = {}): OptNode => {
  const { hints = [], slotted = [] } = scene;
  return { key: JSON.stringify([source.kind, dataOf(source, slotted)], withoutLocations), source, hints, slotted, parts };
};

const collect = <Item>(parts: readonly Part[], pick: (part: Part) => Item | undefined): readonly Item[] => parts.flatMap((part): readonly Item[] => {
  const picked = pick(part);
  const own = picked === undefined ? [] : [picked];
  return part.kind === "bind" ? [...own, ...collect(part.body, pick)] : own;
});

const nodeChildren = (node: Readonly<OptNode>): readonly AppliedId[] => collect(node.parts, (part) => part.kind === "child" ? part.child : undefined);
const nodeBinders = (node: Readonly<OptNode>): readonly Slot[] => collect(node.parts, (part) => part.kind === "bind" ? part.slot : undefined);
const nodeReferences = (node: Readonly<OptNode>): readonly Slot[] => collect(node.parts, (part) => part.kind === "slot" ? part.slot : undefined);

// The node with its children replaced in part order.
const replaceChildren = (node: Readonly<OptNode>, children: readonly AppliedId[]): OptNode => {
  let index = 0;
  const walk = (parts: readonly Part[]): readonly Part[] => parts.map((part): Part => {
    if (part.kind === "child") {
      const child = children.at(index) ?? part.child;
      index += 1;
      return { kind: "child", child };
    }
    return part.kind === "bind" ? { ...part, body: walk(part.body) } : part;
  });
  return { ...node, parts: walk(node.parts) };
};

export type { OptGraph, OptNode, Part, Term };
export { bindAround, capabilityHead, childPart, language, nodeBinders, nodeChildren, nodeReferences, nowhere, optNode, patternCaptures, renamePattern, replaceChildren, slotPart, writtenForm };

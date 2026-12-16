import type { AppliedId, EGraph, Language, NodeVisitor, Slot } from "#src/egraph/egraph.ts";
import type { CapabilityArgument, CapabilityInstance, Cases, Comput, EffectReference, Loc, Pattern, Type, Value } from "#src/syntax.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { withoutCaptures } from "#src/types/normalize.ts";
import { writtenId } from "#src/effects/variables.ts";

// LMIR as a slotted e-graph language (ltir.typ, 최적화). Local values, joins and named capability variables are slots, so
// Binders scope them and rewrites never capture them. An unnamed capability resolves by its written form in the scope
// The term runs in, so it stays data, and a rule that moves a term checks the scopes it moves the term across.
// A type part is a variable the node's written types name (optimize/type-labels.ts): a slot like any other, but no
// Term of the node uses it, so nothing runs or holds it.
type Part =
  | { readonly kind: "slot"; readonly slot: Slot }
  | { readonly kind: "type"; readonly slot: Slot }
  | { readonly kind: "child"; readonly child: AppliedId }
  | { readonly kind: "bind"; readonly slot: Slot; readonly body: readonly Part[] };

type Term = Value | Comput;

// A capability a call or perform hands, as the callee or operation names it: by its name when the effect is named,
// Otherwise by its instance, whose variable the caller's own unnamed effect of that instance fills implicitly.
interface CapUse {
  // The effect's instance, without captures.
  readonly instance: CapabilityInstance;
  readonly name?: string;
  // Whether the slot is the variable a left-out slot of the instance takes where the term was encoded, so nothing
  // Hands it by name.
  readonly implicit: boolean;
}

// The cap instance a perform performs.
interface Instance {
  readonly capability: string;
  readonly args?: readonly Type[];
}

interface OptNode {
  // Every field that is neither a slot nor a child, without source locations, so equal terms share a node.
  readonly key: string;
  // The source term; its children, binder names and slotted references are rebuilt from the parts.
  readonly source: Term;
  // The source names of the binders in binding order, which the rebuilt program keeps where it can.
  readonly hints: readonly string[];
  // The variable a binder must stay: an unnamed effect binds the variable its instance names ({Log} is {Log: Log}).
  readonly exact: readonly (CapabilityInstance | undefined)[];
  // For a call through a local or a forced callee its capability arguments: whether each is a slot.
  readonly slotted: readonly boolean[];
  // For a call of a known callee and a perform: every effect the callee or operation takes, one slot each, after the
  // Performed capability's slot. Every capability the term uses is then a slot, so moving it renames them all.
  readonly caps?: readonly CapUse[];
  // For a perform: the instance its slot stands for, which decoding writes when the slot is that unnamed effect.
  readonly performed?: Instance;
  // For a thunk, roll or handler that builds a heap cell: its first reference is the Alloc the cell comes from.
  readonly allocates?: boolean;
  // A term that resolves a capability by written form where the encoder could not see what fills it.
  readonly opaque?: boolean;
  readonly parts: readonly Part[];
}

const visitParts = (parts: readonly Part[], visitor: Readonly<NodeVisitor>): readonly Part[] => parts.map((part): Part => {
  if (part.kind === "slot" || part.kind === "type") { return { kind: part.kind, slot: visitor.slot(part.slot) }; }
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
const typePart = (slot: Slot): Part => ({ kind: "type", slot });
const childPart = (child: AppliedId): Part => ({ kind: "child", child });
const bindAround = (slots: readonly Slot[], body: readonly Part[]): readonly Part[] => {
  let inner = body;
  for (const slot of slots.toReversed()) { inner = [{ kind: "bind", slot, body: inner }]; }
  return inner;
};

const nowhere: Loc = { line: 0, column: 0 };

// The written form an unnamed capability resolves by, which is also the name its evidence goes by (ltir.typ:75). Captures
// Are not part of it, as a call hands them (typing/call-capabilities.ts), so a substituted `T at {Alloc}` finds its evidence.
const writtenInstance = (capability: string, args: readonly Type[] | undefined): CapabilityInstance => args === undefined ? { capability, loc: nowhere } : { capability, args: args.map((argument) => withoutCaptures(argument)), loc: nowhere };

// How a call or perform hands the effect, by its instance and name.
const capUseOf = (effect: Readonly<EffectReference>, implicit: boolean): CapUse => {
  const instance = writtenInstance(effect.capability, effect.args);
  return { instance, ...effect.name === undefined ? {} : { name: effect.name }, implicit };
};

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

const argumentData = (argument: CapabilityArgument, slotted: boolean): unknown => slotted ? [writtenId(argument.target)] : [writtenId(argument.target), writtenId(argument.variable)];

const noData = (): unknown => [];
const noDupDrop = (): never => { throw new Error("internal error: LMIR has no dup or drop"); };

// A call of a known callee keeps no capability argument as data: its caps say what each slot fills.
const callData = (source: Extract<Comput, { readonly kind: "call" }>, slotted: readonly boolean[], scene: NodeScene): unknown => {
  if (scene.caps !== undefined) { return [source.callee.kind === "name" ? source.callee.name : undefined, source.typeArguments]; }
  const callee = source.callee.kind === "name" && slotted.at(source.capabilityArguments.length) !== true ? source.callee.name : undefined;
  return [callee, source.typeArguments, source.capabilityArguments.map((argument, index) => argumentData(argument, slotted.at(index) === true))];
};

const performData = (source: Extract<Comput, { readonly kind: "perform" }>, scene: NodeScene): unknown => {
  if (scene.caps !== undefined) { return [source.tag]; }
  return [source.capability, source.args, source.tag, source.capabilityArguments];
};

// The fields of a node that are neither slots nor children.
const nodeData: Cases<Term, (slotted: readonly boolean[], scene: NodeScene) => unknown> = {
  name: (source) => (slotted) => slotted.length > 0 ? [] : [source.name],
  tag: (source) => () => [source.value],
  bundleAccess: (source) => () => [source.tag],
  assertValue: (source) => () => [source.type],
  assertComput: (source) => () => [source.type],
  call: (source) => (slotted, scene) => callData(source, slotted, scene),
  bundle: (source) => () => source.entries.map((entry) => entry.tag),
  function: (source) => (slotted) => [source.aborts, source.typeParameters, source.effects.map((effect) => [effect.capability, effect.args, effect.name === undefined]), source.parameters.map((parameter) => parameter.type), source.result, slotted],
  perform: (source) => (_slotted, scene) => performData(source, scene),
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

type Data = (slotted: readonly boolean[], scene: NodeScene) => unknown;
const dataOf = (source: Term, slotted: readonly boolean[], scene: NodeScene): unknown => isValue(source) ? dispatch<Value, Value["kind"], Data>(source, nodeData)(slotted, scene) : dispatch<Comput, Comput["kind"], Data>(source, nodeData)(slotted, scene);

type NodeScene = Partial<Pick<OptNode, "hints" | "exact" | "slotted" | "caps" | "performed" | "allocates" | "opaque">>;

const optNode = (source: Term, parts: readonly Part[], scene: NodeScene = {}): OptNode => {
  const { hints = [], exact = [], slotted = [], caps, performed, allocates, opaque } = scene;
  const shape = [caps?.map((cap) => [writtenId(cap.instance), cap.name]), performed, allocates, opaque];
  return { key: JSON.stringify([source.kind, dataOf(source, slotted, scene), shape], withoutLocations), source, hints, exact, slotted, parts, ...caps === undefined ? {} : { caps }, ...performed === undefined ? {} : { performed }, ...allocates === true ? { allocates } : {}, ...opaque === true ? { opaque } : {} };
};

const collect = <Item>(parts: readonly Part[], pick: (part: Part) => Item | undefined): readonly Item[] => parts.flatMap((part): readonly Item[] => {
  const picked = pick(part);
  const own = picked === undefined ? [] : [picked];
  return part.kind === "bind" ? [...own, ...collect(part.body, pick)] : own;
});

const nodeChildren = (node: Readonly<OptNode>): readonly AppliedId[] => collect(node.parts, (part) => part.kind === "child" ? part.child : undefined);
const nodeBinders = (node: Readonly<OptNode>): readonly Slot[] => collect(node.parts, (part) => part.kind === "bind" ? part.slot : undefined);
const nodeReferences = (node: Readonly<OptNode>): readonly Slot[] => collect(node.parts, (part) => part.kind === "slot" ? part.slot : undefined);
const nodeTypeReferences = (node: Readonly<OptNode>): readonly Slot[] => collect(node.parts, (part) => part.kind === "type" ? part.slot : undefined);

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

export type { CapUse, Instance, NodeScene, OptGraph, OptNode, Part, Term };
export { bindAround, capUseOf, childPart, language, nodeBinders, nodeChildren, nodeReferences, nodeTypeReferences, nowhere, optNode, patternCaptures, renamePattern, replaceChildren, slotPart, typePart, writtenInstance };

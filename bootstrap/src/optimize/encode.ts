import type { AppliedId, EGraph, Slot } from "#src/egraph/egraph.ts";
import type { CapabilityArgument, Cases, Comput, Type, Value, WithEntry } from "#src/syntax.ts";
import type { OptNode, Part, Term } from "#src/optimize/language.ts";
import { bindAround, childPart, optNode, patternCaptures, slotPart, writtenForm } from "#src/optimize/language.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { freshSlot } from "#src/egraph/egraph.ts";

type Namespace = "value" | "capability" | "join";

// A declaration's parameters and named effects are free in its body graph under these slots.
const rootSlot = (namespace: Namespace, name: string): string => `${namespace}:${name}`;

type EncodeGraph = Readonly<Pick<EGraph<OptNode>, "add">>;
type Scope = Readonly<Record<Namespace, Readonly<ReadonlyMap<string, Slot>>>>;

const emptyScope: Scope = { value: new Map(), capability: new Map(), join: new Map() };

interface Encoding {
  // Applied to every type the term writes: an inlined function's type arguments.
  readonly mapType?: (type: Readonly<Type>) => Type;
  // The caller's capability variables an inlined function's unnamed effects are handed, by written form.
  readonly handed?: Readonly<ReadonlyMap<string, Slot>>;
}

const bindNames = (scope: Scope, namespace: Namespace, names: readonly string[]): { readonly scope: Scope; readonly slots: readonly Slot[] } => {
  const slots = names.map(() => freshSlot());
  const map = new Map(scope[namespace]);
  for (const [index, name] of names.entries()) { map.set(name, slots.at(index) ?? freshSlot()); }
  return { scope: { ...scope, [namespace]: map }, slots };
};

type MapType = (type: Readonly<Type>) => Type;

const same = <Source extends Term>(source: Source) => (): Source => source;

const retyping: Cases<Term, (mapType: MapType) => Term> = {
  name: same, tag: same, tuple: same, thunk: same, roll: same, unroll: same,
  force: same, return: same, bundleAccess: same, bundle: same, let: same, match: same, jump: same, abort: same, dup: same, drop: same,
  assertValue: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  assertComput: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  call: (source) => (mapType) => ({ ...source, typeArguments: source.typeArguments.map(mapType) }),
  function: (source) => (mapType) => ({ ...source, effects: source.effects.map((effect) => effect.args === undefined ? effect : { ...effect, args: effect.args.map(mapType) }), parameters: source.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })), result: mapType(source.result) }),
  perform: (source) => (mapType) => source.args === undefined ? source : { ...source, args: source.args.map(mapType) },
  handler: (source) => (mapType) => ({ ...source, result: mapType(source.result), capabilities: source.capabilities.map((capability) => capability.args === undefined ? capability : { ...capability, args: capability.args.map(mapType) }) }),
  with: (source) => (mapType) => ({ ...source, entries: source.entries.map((entry): WithEntry => entry.kind === "handlerEntry" ? { ...entry, bindings: entry.bindings.map((binding) => binding.args === undefined ? binding : { ...binding, args: binding.args.map(mapType) }) } : { ...entry, parameters: entry.parameters.map((parameter) => ({ ...parameter, type: mapType(parameter.type) })) }) }),
};

// What a case of the encoding tables can do in the scope it encodes.
interface Step {
  readonly scope: Scope;
  readonly add: (source: Term, parts: readonly Part[], scene?: { readonly hints?: readonly string[]; readonly slotted?: readonly boolean[] }) => AppliedId;
  readonly term: (term: Term, scope: Scope) => AppliedId;
  // The caller's variable for an unnamed effect of an inlined function, by written form.
  readonly handed: (written: string) => Slot | undefined;
}

const children = (step: Step, terms: readonly Term[], scope: Scope = step.scope): readonly Part[] => terms.map((term) => childPart(step.term(term, scope)));

// A capability argument names the caller's variable, or the caller's written form when the caller's effect is unnamed.
const capabilityArguments = (step: Step, written: readonly CapabilityArgument[]): { readonly parts: readonly Part[]; readonly slotted: readonly boolean[] } => {
  const slots = written.map((argument) => step.scope.capability.get(argument.capability) ?? step.handed(argument.capability));
  return { parts: slots.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]), slotted: slots.map((slot) => slot !== undefined) };
};

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

const encodePerform = (term: Of<"perform">, step: Step): AppliedId => {
  const variable = term.args === undefined ? step.scope.capability.get(term.capability) : undefined;
  const performed = variable ?? step.handed(writtenForm(term.capability, term.args));
  const handed = capabilityArguments(step, term.capabilityArguments ?? []);
  const source = performed === undefined || variable !== undefined ? term : { ...term, capability: "", args: undefined };
  const parts = [...performed === undefined ? [] : [slotPart(performed)], ...handed.parts, ...children(step, term.arguments)];
  return step.add(source, parts, { slotted: [performed !== undefined, ...handed.slotted] });
};

// A named effect whose name the enclosing scope binds is filled from that variable where a handler is built
// (with-handlers.ts, requiredEvidence), so it stays a reference to it; any other named effect binds a fresh one.
const encodeFunction = (term: Of<"function">, step: Step): AppliedId => {
  const named = term.effects.flatMap((effect) => effect.name === undefined ? [] : [effect.name]);
  const filled = named.map((name) => step.scope.capability.get(name));
  const fresh = named.filter((_name, index) => filled.at(index) === undefined);
  const effects = bindNames(step.scope, "capability", fresh);
  const parameters = bindNames(effects.scope, "value", term.parameters.map((parameter) => parameter.name));
  const references = filled.flatMap((slot) => slot === undefined ? [] : [slotPart(slot)]);
  const parts = [...references, ...bindAround([...effects.slots, ...parameters.slots], [childPart(step.term(term.body, parameters.scope))])];
  return step.add(term, parts, { hints: [...fresh, ...term.parameters.map((parameter) => parameter.name)], slotted: filled.map((slot) => slot !== undefined) });
};

const encodeWith = (term: Of<"with">, step: Step): AppliedId => {
  const capabilities = bindNames(step.scope, "capability", term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => binding.name) : []));
  const joins = bindNames(capabilities.scope, "join", term.entries.flatMap((entry) => entry.kind === "joinEntry" ? [entry.name] : []));
  const inner = joins.scope;
  const entries = term.entries.map((entry): Part => {
    if (entry.kind === "handlerEntry") { return childPart(step.term(entry.handler, inner)); }
    const parameters = bindNames(inner, "value", entry.parameters.map((parameter) => parameter.name));
    const body = childPart(step.term(entry.joinBody, parameters.scope));
    return bindAround(parameters.slots, [body]).at(0) ?? body;
  });
  const parameterHints = term.entries.flatMap((entry) => entry.kind === "joinEntry" ? entry.parameters.map((parameter) => parameter.name) : []);
  const outer = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => binding.name) : [entry.name]);
  const slots = term.entries.flatMap((entry) => entry.kind === "handlerEntry" ? entry.bindings.map((binding) => capabilities.scope.capability.get(binding.name) ?? freshSlot()) : [joins.scope.join.get(entry.name) ?? freshSlot()]);
  const body = childPart(step.term(term.body, inner));
  return step.add(term, bindAround(slots, [...entries, body]), { hints: [...outer, ...parameterHints] });
};

const encodeCall = (term: Of<"call">, step: Step): AppliedId => {
  const handed = capabilityArguments(step, term.capabilityArguments);
  // A named callee is a global unless a local function-typed variable carries that name.
  const local = term.callee.kind === "name" ? step.scope.value.get(term.callee.name) : undefined;
  const named = local === undefined ? [] : [slotPart(local)];
  const callee = term.callee.kind === "name" ? named : children(step, [term.callee]);
  return step.add(term, [...handed.parts, ...callee, ...children(step, term.arguments)], { slotted: [...handed.slotted, local !== undefined] });
};

const encodeMatch = (term: Of<"match">, step: Step): AppliedId => {
  const captures = term.cases.map((matchCase) => patternCaptures(matchCase.pattern));
  const cases = term.cases.flatMap((matchCase, index) => {
    const bound = bindNames(step.scope, "value", captures.at(index) ?? []);
    return bindAround(bound.slots, [childPart(step.term(matchCase.body, bound.scope))]);
  });
  return step.add(term, [...children(step, [term.value]), ...cases], { hints: captures.flat() });
};

const noDupDrop = (): never => { throw new Error("internal error: LMIR has no dup or drop"); };

const encoding: Cases<Term, (step: Step) => AppliedId> = {
  name: (term) => (step) => {
    const slot = step.scope.value.get(term.name);
    return slot === undefined ? step.add(term, []) : step.add(term, [slotPart(slot)], { slotted: [true] });
  },
  tag: (term) => (step) => step.add(term, []),
  tuple: (term) => (step) => step.add(term, children(step, term.items)),
  thunk: (term) => (step) => step.add(term, children(step, [term.body])),
  roll: (term) => (step) => step.add(term, children(step, [term.value])),
  unroll: (term) => (step) => step.add(term, children(step, [term.value])),
  assertValue: (term) => (step) => step.add(term, children(step, [term.value])),
  force: (term) => (step) => step.add(term, children(step, [term.value])),
  return: (term) => (step) => step.add(term, children(step, [term.value])),
  abort: (term) => (step) => step.add(term, children(step, [term.value])),
  assertComput: (term) => (step) => step.add(term, children(step, [term.value])),
  call: (term) => (step) => encodeCall(term, step),
  bundleAccess: (term) => (step) => step.add(term, children(step, [term.bundle])),
  bundle: (term) => (step) => step.add(term, children(step, term.entries.map((entry) => entry.value))),
  function: (term) => (step) => encodeFunction(term, step),
  perform: (term) => (step) => encodePerform(term, step),
  let: (term) => (step) => {
    const bound = bindNames(step.scope, "value", [term.name]);
    const body = childPart(step.term(term.body, bound.scope));
    return step.add(term, [...children(step, [term.value]), ...bindAround(bound.slots, [body])], { hints: [term.name] });
  },
  match: (term) => (step) => encodeMatch(term, step),
  jump: (term) => (step) => {
    const slot = step.scope.join.get(term.name);
    if (slot === undefined) { throw new Error(`internal error: the LMIR jump to '${term.name}' has no join in scope`); }
    return step.add(term, [slotPart(slot), ...children(step, term.arguments)]);
  },
  handler: (term) => (step) => step.add(term, children(step, term.capabilities.flatMap((capability) => capability.entries.map((entry) => entry.value)))),
  with: (term) => (step) => encodeWith(term, step),
  dup: noDupDrop,
  drop: noDupDrop,
};

class Encoder {
  readonly #graph: EncodeGraph;
  readonly #encoding: Encoding;

  public constructor(graph: EncodeGraph, options: Encoding = {}) {
    this.#graph = graph;
    this.#encoding = options;
  }

  public term(written: Term, scope: Scope): AppliedId {
    const { mapType, handed } = this.#encoding;
    const term = mapType === undefined ? written : dispatch(written, retyping)(mapType);
    const step: Step = {
      scope,
      add: (source, parts, scene) => this.#graph.add(optNode(source, parts, scene)),
      term: (inner, innerScope) => this.term(inner, innerScope),
      handed: (form) => handed?.get(form),
    };
    return isValue(term) ? dispatch<Value, Value["kind"], (step: Step) => AppliedId>(term, encoding)(step) : dispatch<Comput, Comput["kind"], (step: Step) => AppliedId>(term, encoding)(step);
  }
}

export type { Encoding, Namespace, Scope };
export { Encoder, emptyScope, rootSlot };

import type { AppliedId, EGraph } from "#src/egraph/egraph.ts";
import type { Cases, Comput, Value } from "#src/syntax.ts";
import type { Encoding, MapType, Of, Scope, Step } from "#src/optimize/encode-scope.ts";
import type { OptNode, Term } from "#src/optimize/language.ts";
import { allocation, encodeCall, encodeFunction, encodeHandler, encodePerform, encodeWith } from "#src/optimize/encode-capabilities.ts";
import { bindAround, childPart, optNode, patternCaptures, slotPart } from "#src/optimize/language.ts";
import { bindNames, children, retypeFunction, retypeHandler, retypeWith } from "#src/optimize/encode-scope.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";

type EncodeGraph = Readonly<Pick<EGraph<OptNode>, "add" | "equivalent" | "findApplied" | "language" | "nodesApplied" | "version">>;

const same = <Source extends Term>(source: Source) => (): Source => source;

const retyping: Cases<Term, (mapType: MapType) => Term> = {
  name: same, tag: same, tuple: same, thunk: same, roll: same, unroll: same,
  force: same, return: same, bundleAccess: same, bundle: same, let: same, match: same, jump: same, abort: same, dup: same, drop: same,
  assertValue: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  assertComput: (source) => (mapType) => ({ ...source, type: mapType(source.type) }),
  call: (source) => (mapType) => ({ ...source, typeArguments: source.typeArguments.map(mapType) }),
  function: (source) => (mapType) => retypeFunction(source, mapType),
  perform: (source) => (mapType) => source.args === undefined ? source : { ...source, args: source.args.map(mapType) },
  handler: (source) => (mapType) => retypeHandler(source, mapType),
  with: (source) => (mapType) => retypeWith(source, mapType),
};

const encodeMatch = (term: Of<"match">, step: Step): AppliedId => {
  const captures = term.cases.map((matchCase) => patternCaptures(matchCase.pattern));
  const cases = term.cases.flatMap((matchCase, index) => {
    const bound = bindNames(step.scope, "value", captures.at(index) ?? []);
    return bindAround(bound.slots, [childPart(step.term(matchCase.body, bound.scope))]);
  });
  return step.add(term, [...children(step, [term.value]), ...cases], { hints: captures.flat() });
};

// A roll whose value is a bare tag builds no cell.
const rollBuilds = (term: Of<"roll">): boolean => term.value.kind !== "tag";

const noDupDrop = (): never => { throw new Error("internal error: LMIR has no dup or drop"); };

const encoding: Cases<Term, (step: Step) => AppliedId> = {
  name: (term) => (step) => {
    const slot = step.scope.value.get(term.name);
    return slot === undefined ? step.add(term, []) : step.add(term, [slotPart(slot)], { slotted: [true] });
  },
  tag: (term) => (step) => step.add(term, []),
  tuple: (term) => (step) => step.add(term, children(step, term.items)),
  // A thunk's body has no effect set: it names what it uses.
  thunk: (term) => (step) => {
    const body = step.term(term.body, { ...step.scope, implicit: new Map() });
    const built = allocation(step, [childPart(body)], step.captures(body));
    return step.add(term, built.parts, built.scene);
  },
  roll: (term) => (step) => {
    const built = allocation(step, children(step, [term.value]), rollBuilds(term));
    return step.add(term, built.parts, built.scene);
  },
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
  handler: (term) => (step) => encodeHandler(term, step, false),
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
    const { mapType } = this.#encoding;
    const term = mapType === undefined ? written : dispatch(written, retyping)(mapType);
    const step: Step = {
      scope,
      encoding: this.#encoding,
      add: (source, parts, scene) => this.#graph.add(optNode(source, parts, scene)),
      term: (inner, innerScope) => this.term(inner, innerScope),
      captures: (applied) => buildsCell(this.#graph, applied),
      retypeFunction: (source) => mapType === undefined ? source : retypeFunction(source, mapType),
      retypeHandler: (source) => mapType === undefined ? source : retypeHandler(source, mapType),
    };
    return isValue(term) ? dispatch<Value, Value["kind"], (step: Step) => AppliedId>(term, encoding)(step) : dispatch<Comput, Comput["kind"], (step: Step) => AppliedId>(term, encoding)(step);
  }
}

export type { Encoding, Namespace, OperationSignature, Scope } from "#src/optimize/encode-scope.ts";
export { bindCapabilities, effectKey, effectsScope, emptyScope, instanceOf, rootSlot } from "#src/optimize/encode-scope.ts";
export { Encoder };

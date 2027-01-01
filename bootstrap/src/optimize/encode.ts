import type { AppliedId, EGraph } from "#src/egraph/egraph.ts";
import type { Cases, Comput, Value } from "#src/syntax.ts";
import type { Encoding, Of, Scope, Step } from "#src/optimize/encode-scope.ts";
import { Labeler, retyped, scopeResolve } from "#src/optimize/type-labels.ts";
import type { OptNode, Term } from "#src/optimize/language.ts";
import { allocation, encodeCall, encodeFunction, encodeHandler, encodePerform, encodeWith, withEveryArgument } from "#src/optimize/encode-capabilities.ts";
import { bindAround, childPart, optNode, patternCaptures, slotPart, typePart } from "#src/optimize/language.ts";
import { bindNames, children, retypeFunction, retypeHandler } from "#src/optimize/encode-scope.ts";
import { dispatch, isValue } from "#src/syntax.ts";
import { buildsCell } from "#src/optimize/rules/capture.ts";
import { freeNames } from "#src/scope/traverse.ts";

type EncodeGraph = Readonly<Pick<EGraph<OptNode>, "add" | "equivalent" | "findApplied" | "language" | "nodesApplied" | "version">>;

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

// Let x = (let y = a in b) in c is let y = a in let x = b in c, unless c names another y, which the move would bind. The
// Graph gets the second form alone: holding both, every rule that reads a let met each of them, and the forms of a chain
// Of lets grew with its length.
const flattened = (term: Of<"let">): Of<"let"> | undefined => {
  const { value: inner, body } = term;
  if (inner.kind !== "let" || freeNames(body).values.includes(inner.name)) { return undefined; }
  return { ...inner, body: { ...term, value: inner.body } };
};

const encoding: Cases<Term, (step: Step) => AppliedId> = {
  name: (term) => (step) => {
    const slot = step.scope.value.get(term.name);
    return slot === undefined ? step.add(term, []) : step.add(term, [slotPart(slot)], { slotted: [true] });
  },
  tag: (term) => (step) => step.add(term, []),
  tuple: (term) => (step) => step.add(term, children(step, term.items)),
  // A thunk's body has no effect set: it names what it uses.
  thunk: (term) => (step) => {
    const body = step.term(term.body, { ...step.scope, implicit: new Set() });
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
    // The term is already retyped, so the flattened one goes to this case itself, not through step.term.
    const flat = flattened(term);
    if (flat !== undefined) { return encoding.let(flat)(step); }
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
    const step = this.#step(scope);
    const term = mapType === undefined ? written : retyped(withEveryArgument(written, step), mapType);
    return isValue(term) ? dispatch<Value, Value["kind"], (step: Step) => AppliedId>(term, encoding)(step) : dispatch<Comput, Comput["kind"], (step: Step) => AppliedId>(term, encoding)(step);
  }

  #step(scope: Scope): Step {
    const { mapType } = this.#encoding;
    return {
      scope,
      encoding: this.#encoding,
      // A node's types name what the scope binds around it.
      add: (source, parts, scene): AppliedId => {
        const labeler = new Labeler();
        const labeled = retyped(source, (type) => labeler.type(type, scopeResolve(scope)));
        return this.#graph.add(optNode(labeled, [...parts, ...labeler.references.map((slot) => typePart(slot))], scene));
      },
      addLabeled: (source, parts, scene) => this.#graph.add(optNode(source, parts, scene)),
      within: (inner) => this.#step(inner),
      term: (inner, innerScope) => this.term(inner, innerScope),
      captures: (applied) => buildsCell(this.#graph, applied),
      retypeFunction: (source) => mapType === undefined ? source : retypeFunction(source, mapType),
      retypeHandler: (source) => mapType === undefined ? source : retypeHandler(source, mapType),
    };
  }
}

export type { Encoding, Namespace, OperationSignature, Scope } from "#src/optimize/encode-scope.ts";
export { bindCapabilities, effectsScope, emptyScope, instanceOf } from "#src/optimize/encode-scope.ts";
export { Encoder };

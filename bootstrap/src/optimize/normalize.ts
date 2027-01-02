import type { AppliedId, EGraph, Slot } from "#src/egraph/egraph.ts";
import type { NormalRule, NormalizeReport } from "#src/optimize/normalize-report.ts";
import { letParts, nodesOf } from "#src/optimize/rules/graph.ts";
import { nodeChildren, nodeReferences, nodeTypeReferences, replaceChildren, slotPart } from "#src/optimize/language.ts";
import type { Bound } from "#src/optimize/rules/let.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { SlotMap } from "#src/egraph/egraph.ts";
import { Tally } from "#src/optimize/normalize-report.ts";
import { copyable } from "#src/optimize/rules/let.ts";
import { retargeted } from "#src/optimize/type-labels.ts";

// LMIR normalization (ltir.typ, 최적화). The graph holds each term once, hash-consed, and no two classes are ever merged,
// So a class is one node. A term is normalized innermost first: its children, then the rules at its node, and what a
// Rule gives is normalized again. Beta's substitution goes down as an environment: a let that binds a value which may
// Be copied binds the slot in it, and the body is normalized once with the slot standing for the value.

type Let = NonNullable<ReturnType<typeof letParts>>;
type Environment = Readonly<ReadonlyMap<Slot, Bound>>;
const empty: Environment = new Map();

// A node's own references to the bound slot replaced: one its term uses by the variable, one its types name by what
// The value holds. Undefined when the term uses it and the value is no variable, or the types cannot say what it holds.
const reboundAt = (node: Readonly<OptNode>, [slot, { variable, held }]: readonly [Slot, Bound]): OptNode | undefined => {
  const direct = nodeReferences(node).includes(slot);
  const typed = nodeTypeReferences(node).includes(slot);
  if ((direct && variable === undefined) || (typed && held === undefined)) { return undefined; }
  const retyped = typed && held !== undefined ? retargeted(node, slot, held) : node;
  return direct && variable !== undefined ? { ...retyped, parts: retyped.parts.map((part) => part.kind === "slot" && part.slot === slot ? slotPart(variable) : part) } : retyped;
};

const rebound = (node: Readonly<OptNode>, environment: Environment): OptNode | undefined => {
  let current: OptNode = node;
  for (const entry of environment) {
    const next = reboundAt(current, entry);
    if (next === undefined) { return undefined; }
    current = next;
  }
  return current;
};

// The node of a class, which has one.
const nodeOf = (graph: Graph, applied: AppliedId): OptNode => {
  const node = nodesOf(graph, applied).at(0);
  if (node === undefined) { throw new Error(`internal error: e-class ${applied.id} has no node`); }
  return node;
};

class Normalizer {
  readonly #graph: Readonly<EGraph<OptNode>>;
  readonly #rules: readonly Readonly<NormalRule>[];
  readonly #nodeLimit: number;
  readonly #tally: Readonly<Tally>;
  // Each class's normal form in its own slots; a class is one term, which never changes.
  readonly #normal = new Map<number, AppliedId>();

  public constructor(graph: Readonly<EGraph<OptNode>>, rules: readonly Readonly<NormalRule>[], nodeLimit: number) {
    this.#graph = graph;
    this.#rules = rules;
    this.#nodeLimit = nodeLimit;
    this.#tally = new Tally(rules.map(({ name }) => name));
  }

  public normal(applied: AppliedId): AppliedId {
    const found = this.#graph.findApplied(applied);
    const own = { id: found.id, slots: SlotMap.identity(found.slots.keyList()) };
    const known = this.#normal.get(found.id) ?? this.#rebuilt(nodeOf(this.#graph, own), empty);
    if (known === undefined) { throw new Error(`internal error: e-class ${found.id} does not normalize`); }
    this.#normal.set(found.id, known);
    return { id: known.id, slots: known.slots.mapValues((slot) => found.slots.get(slot) ?? slot) };
  }

  // The term's normal form, with the report of the normalization.
  public normalized(applied: AppliedId): { readonly root: AppliedId; readonly report: NormalizeReport } {
    const started = performance.now();
    const root = this.normal(applied);
    return { root, report: this.#tally.report({ ms: performance.now() - started, nodeCount: this.#graph.nodeCount }) };
  }

  // The class normalized with the environment's slots standing for their values, or undefined when one cannot stand
  // Where the class names it.
  #under(applied: AppliedId, environment: Environment): AppliedId | undefined {
    const found = this.#graph.findApplied(applied);
    const bound = [...found.slots.values()].filter((slot) => environment.has(slot));
    if (bound.length === 0) { return this.normal(found); }
    const node = nodeOf(this.#graph, found);
    const named = node.source.kind === "name" ? environment.get(nodeReferences(node).at(0) ?? "") : undefined;
    // The slots the class names are all the environment it needs.
    return named?.value ?? this.#rebuilt(node, new Map(bound.flatMap((slot) => { const entry = environment.get(slot); return entry === undefined ? [] : [[slot, entry] as const]; })));
  }

  #rebuilt(node: Readonly<OptNode>, environment: Environment): AppliedId | undefined {
    const parts = letParts(node);
    if (parts !== undefined) { return this.#let(node, { ...parts, environment }); }
    const children = nodeChildren(node).map((child) => this.#under(child, environment));
    if (children.some((child) => child === undefined)) { return undefined; }
    const own = rebound(replaceChildren(node, children.filter((child) => child !== undefined)), environment);
    return own === undefined ? undefined : this.#ruled(this.#graph.add(own));
  }

  // A let whose value may be copied is its body with the slot standing for the value; one whose body cannot take the
  // Value stays, as every other let does, normalized.
  #let(node: Readonly<OptNode>, { value, slot, body, environment }: Readonly<Let & { readonly environment: Environment }>): AppliedId | undefined {
    const normalValue = this.#under(value, environment);
    if (normalValue === undefined) { return undefined; }
    const bound = copyable(this.#graph, normalValue);
    const substituted = bound === undefined ? undefined : this.#under(body, new Map([...environment, [slot, bound]]));
    if (substituted !== undefined) { this.#tally.substituted(); }
    return substituted ?? this.#kept(node, { value: normalValue, body, environment });
  }

  // The let with its value normalized and its body normalized in the environment.
  #kept(node: Readonly<OptNode>, { value, body, environment }: Readonly<Omit<Let, "slot"> & { readonly environment: Environment }>): AppliedId | undefined {
    const normalBody = this.#under(body, environment);
    const own = normalBody === undefined ? undefined : rebound(replaceChildren(node, [value, normalBody]), environment);
    return own === undefined ? undefined : this.#ruled(this.#graph.add(own));
  }

  // The class with the first rule that changes it applied, and what it gives normalized.
  #ruled(applied: AppliedId): AppliedId {
    const node = nodeOf(this.#graph, applied);
    for (const { name, rule, grows } of this.#rules) {
      const stopped = grows === true && this.#graph.nodeCount > this.#nodeLimit;
      if (stopped) { this.#tally.exhaust(); }
      const target = stopped ? undefined : this.#tally.tried(name, () => {
        const given = rule(this.#graph, node);
        return given === undefined || this.#graph.equivalent(given, applied) ? undefined : given;
      });
      if (target !== undefined) { return this.normal(target); }
    }
    return applied;
  }
}

export { Normalizer };
export type { NormalRule, NormalizeReport } from "#src/optimize/normalize-report.ts";

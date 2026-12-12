import { capabilityHead, nodeChildren } from "#src/optimize/language.ts";
import type { AppliedId } from "#src/egraph/egraph.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";
import type { OptNode } from "#src/optimize/language.ts";
import { nodesOf } from "#src/optimize/rules/graph.ts";

// The capabilities a perform or call names by written form rather than through a slot.
const writtenCapabilities = (node: Readonly<OptNode>): readonly string[] => {
  const { source } = node;
  if (source.kind === "call") { return source.capabilityArguments.filter((_argument, index) => node.slotted.at(index) !== true).map((argument) => argument.capability); }
  if (source.kind !== "perform") { return []; }
  const handed = (source.capabilityArguments ?? []).filter((_argument, index) => node.slotted.at(index + 1) !== true).map((argument) => argument.capability);
  return node.slotted.at(0) === true ? handed : [source.capability, ...handed];
};

// The capabilities still free in the node's children: a function's body leaves out the unnamed effects it binds.
const inside = (node: Readonly<OptNode>, ambient: Readonly<ReadonlySet<string>>): ReadonlySet<string> => {
  if (node.source.kind !== "function") { return ambient; }
  const bound = new Set(node.source.effects.flatMap((effect) => effect.name === undefined ? [effect.capability] : []));
  return bound.size === 0 ? ambient : new Set([...ambient].filter((head) => !bound.has(head)));
};

// Whether some representative of the class names one of the function's unnamed capabilities by written form, which the
// Checker counts as a capture though the e-graph holds no slot for it. A function written inside binds its own unnamed
// Effects, so its body naming them captures nothing.
class WrittenCapture {
  readonly #graph: Graph;
  // Keyed by class and the capabilities still free there, so a function's body is searched apart from its surroundings.
  readonly #memo = new Map<string, boolean>();

  public constructor(graph: Graph) {
    this.#graph = graph;
  }

  public names(applied: AppliedId, ambient: Readonly<ReadonlySet<string>>): boolean {
    const key = `${this.#graph.findApplied(applied).id} ${[...ambient].join(" ")}`;
    const known = this.#memo.get(key);
    if (known !== undefined) { return known; }
    this.#memo.set(key, false);
    const names = nodesOf(this.#graph, applied).some((node) => writtenCapabilities(node).some((name) => ambient.has(capabilityHead(name))) || nodeChildren(node).some((child) => this.names(child, inside(node, ambient))));
    this.#memo.set(key, names);
    return names;
  }
}

// Whether building a thunk or handler from the class makes a heap cell, by the checker's judgement (capturesAnything): it
// Holds a local value or capability variable, through a slot or by written form. With an Alloc in scope that cell is an
// Allocation the user's allocator observes, so a rule may drop the building only when this is false.
const buildsCell = (graph: Graph, applied: AppliedId, ambient: Readonly<ReadonlySet<string>>): boolean => graph.findApplied(applied).slots.values().size > 0 || new WrittenCapture(graph).names(applied, ambient);

export { buildsCell };

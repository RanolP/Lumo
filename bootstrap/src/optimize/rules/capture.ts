import type { AppliedId, Slot } from "#src/egraph/egraph.ts";
import type { OptNode, Part } from "#src/optimize/language.ts";
import type { Graph } from "#src/optimize/rules/graph.ts";
import { SlotMap } from "#src/egraph/egraph.ts";

// The slots a class holds from where it is built, in the class's own slots, by the checker's judgement
// (capturesAnything over freeNames): a function binds all its effects, so the variables the encoder fills a function's
// Effects from (a handler's requirements, a named effect where the handler is built) are not held.
class Captures {
  readonly #graph: Graph;
  readonly #memo = new Map<number, ReadonlySet<Slot>>();

  public constructor(graph: Graph) {
    this.#graph = graph;
  }

  // The held slots of the class, as the applied id names them.
  public of(applied: AppliedId): ReadonlySet<Slot> {
    const found = this.#graph.findApplied(applied);
    const own = this.#canonical(found.id, found.slots);
    return new Set([...own].flatMap((slot) => { const named = found.slots.get(slot); return named === undefined ? [] : [named]; }));
  }

  #canonical(id: number, slots: Readonly<SlotMap>): ReadonlySet<Slot> {
    const known = this.#memo.get(id);
    if (known !== undefined) { return known; }
    // A class reached again through a cycle holds at most its free slots.
    this.#memo.set(id, slots.keys());
    const held = new Set<Slot>();
    for (const node of this.#graph.nodesApplied({ id, slots: SlotMap.identity(slots.keys()) })) {
      for (const slot of this.#node(node)) { held.add(slot); }
    }
    this.#memo.set(id, held);
    return held;
  }

  #node(node: Readonly<OptNode>): ReadonlySet<Slot> {
    // The variables a function's effects are filled from are its own effects' inside it.
    const filled = node.source.kind === "function" ? node.slotted.filter(Boolean).length : 0;
    const own = new Set(node.parts.slice(0, filled).flatMap((part) => part.kind === "slot" ? [part.slot] : []));
    return new Set([...this.#parts(node.parts.slice(filled))].filter((slot) => !own.has(slot)));
  }

  #parts(parts: readonly Part[]): ReadonlySet<Slot> {
    return new Set(parts.flatMap((part) => [...this.#part(part)]));
  }

  #part(part: Readonly<Part>): ReadonlySet<Slot> {
    if (part.kind === "slot") { return new Set([part.slot]); }
    // What a written type names is not held: types are erased.
    if (part.kind === "type") { return new Set(); }
    if (part.kind === "child") { return this.of(part.child); }
    return new Set([...this.#parts(part.body)].filter((slot) => slot !== part.slot));
  }
}

// Whether building a thunk or handler from the class makes a heap cell, by the checker's judgement: it holds a local
// Value or capability variable. With an Alloc in scope that cell is an allocation the user's allocator observes, so a
// Rule may drop the building only when this is false.
const buildsCell = (graph: Graph, applied: AppliedId): boolean => new Captures(graph).of(applied).size > 0;

export { buildsCell };

import type { AppliedId, CostFunction, Language, RecExpr } from "#src/egraph/egraph.ts";
import { EGraph, SlotMap } from "#src/egraph/egraph.ts";
import { applySlots, childrenOf, weakShape } from "#src/egraph/language.ts";
import type { Shape } from "#src/egraph/language.ts";
import { subsetOf } from "#src/egraph/slot.ts";

const verify = (condition: boolean, message: string): void => {
  if (!condition) { throw new Error(`E-graph invariant: ${message}`); }
};

class CheckedGraph<Node> extends EGraph<Node> {
  readonly #language: Language<Node>;

  public constructor(language: Language<Node>) {
    super(language);
    this.#language = language;
  }

  #checkClass(id: number): void {
    const { originalSlots, parent, nodes, usages } = this.classes[id];
    const root = super.findApplied({ id, slots: SlotMap.identity(originalSlots) });
    verify(subsetOf(parent.slots.keys(), this.classes[parent.id].originalSlots), `class ${id} has unknown parent slots`);
    verify(subsetOf(parent.slots.values(), originalSlots), `class ${id} has unknown local slots`);
    verify(root.slots.size === this.classes[root.id].parent.slots.size && subsetOf(root.slots.keys(), this.classes[root.id].parent.slots.keys()), `class ${id} has mismatched leader slots`);
    if (parent.id === id) {
      verify([...parent.slots.entries()].every(([from, to]) => from === to), `leader ${id} has a nonidentity renaming`);
      verify(nodes.size > 0, `leader ${id} has no nodes`);
    } else {
      verify(nodes.size === 0, `merged class ${id} owns nodes`);
      verify([...usages].every((key) => this.pending.has(key)), `merged class ${id} has an unscheduled user`);
    }
  }

  #checkNode(owner: number, shape: Shape<Node>): void {
    const real = applySlots(this.#language, shape.node, shape.slots);
    const calculated = weakShape(this.#language, real);
    verify(subsetOf(this.classes[owner].parent.slots.keys(), calculated.slots.values()), `class ${owner} has excess slots for ${shape.key}`);
    if (this.pending.has(shape.key)) { return; }
    verify(calculated.key === shape.key && calculated.slots.equals(shape.slots), `noncanonical shape ${shape.key}`);
    for (const child of childrenOf(this.#language, real)) {
      const found = super.findApplied(child);
      verify(found.id === child.id && found.slots.equals(child.slots), `stale child ${child.id} in ${shape.key}`);
    }
  }

  #checkRow(key: string, owner: number, shape: Shape<Node>): number {
    verify(shape.key === key && this.classes[owner].nodes.has(key), `hashcons disagrees with class ${owner} for ${key}`);
    this.#checkNode(owner, shape);
    const childIds = new Set(childrenOf(this.#language, shape.node).map(({ id }) => id));
    for (const id of childIds) { verify(this.classes[id].usages.has(key), `class ${id} is missing user ${key}`); }
    return childIds.size;
  }

  #checkClasses(): { readonly nodes: number; readonly usages: number } {
    let nodes = 0;
    let usages = 0;
    for (const entry of this.classes) {
      this.#checkClass(entry.id);
      nodes += entry.nodes.size;
      usages += entry.usages.size;
    }
    return { nodes, usages };
  }

  #check(): void {
    const indexed = this.#checkClasses();
    verify(indexed.nodes === this.hashcons.size, "class membership and hashcons sizes differ");
    let usages = 0;
    for (const [key, { owner, shape }] of this.hashcons) { usages += this.#checkRow(key, owner, shape); }
    verify(usages === indexed.usages, "usage index has extraneous entries");
    for (const key of this.pending) { verify(this.hashcons.has(key), `pending shape is absent: ${key}`); }
  }

  public override add(node: Readonly<Node>): AppliedId {
    const result = super.add(node);
    this.#check();
    return result;
  }

  public override lookup(node: Readonly<Node>): AppliedId | undefined {
    const result = super.lookup(node);
    this.#check();
    return result;
  }

  public resolve(applied: AppliedId): AppliedId {
    const result = super.findApplied(applied);
    this.#check();
    return result;
  }

  public override equivalent(left: AppliedId, right: AppliedId): boolean {
    const result = super.equivalent(left, right);
    this.#check();
    return result;
  }

  public override union(left: AppliedId, right: AppliedId): boolean {
    const result = super.union(left, right);
    this.#check();
    return result;
  }

  public override rebuild(): void {
    super.rebuild();
    verify(this.pending.size === 0, "rebuild left shapes pending");
    this.#check();
  }

  public override extract(root: AppliedId, cost?: CostFunction<Node>): RecExpr<Node> {
    const result = super.extract(root, cost);
    this.#check();
    return result;
  }
}

export { CheckedGraph };

// Ported from slotted-egraphs 0.0.36 (https://github.com/memoryleak47/slotted-egraphs/, Apache-2.0 OR MIT).
import type { AppliedId, Language, RecExpr, Shape } from "#src/egraph/language.ts";
import { Extraction, astSize } from "#src/egraph/extract.ts";
import { SlotMap, freshSlot, intersect } from "#src/egraph/slot.ts";
import { applySlots, childrenOf, mapChildren, weakShape } from "#src/egraph/language.ts";
import type { CostFunction } from "#src/egraph/extract.ts";
import type { SlotSet } from "#src/egraph/slot.ts";

interface EClass {
  readonly id: number;
  readonly originalSlots: SlotSet;
  readonly nodes: Set<string>;
  readonly usages: Set<string>;
  // Winner's slots → this class's original slots. A leader maps to itself.
  parent: AppliedId;
}

interface ENode<Node> {
  readonly owner: number;
  // Shape's slots → owner's slots, including any redundant slots of this node.
  readonly shape: Shape<Node>;
}

class EGraph<Node> {
  protected readonly classes: EClass[] = [];
  protected readonly hashcons = new Map<string, ENode<Node>>();
  protected readonly pending = new Set<string>();
  readonly #language: Language<Node>;
  // Counts the changes that can move a node between classes or rename a class's slots; add makes a new class and changes
  // No other, so it leaves the count. Callers key what they read from a class on it.
  #version = 0;
  // Classes whose nodes or slots changed since changedSince last ran: added, merged, shrunk, or with a node re-indexed.
  readonly #changed = new Set<number>();

  public constructor(language: Language<Node>) {
    this.#language = language;
  }

  public get language(): Language<Node> { return this.#language; }

  public get nodeCount(): number { return this.hashcons.size; }

  public get version(): number { return this.#version; }

  public *classApplications(): IterableIterator<AppliedId> {
    for (const { id, parent } of this.classes) {
      if (id === parent.id) { yield { id, slots: parent.slots }; }
    }
  }

  // Read representatives in the application's slot context, refreshing private and retired slots.
  public *nodesApplied(applied: AppliedId): IterableIterator<Node> {
    const root = this.findApplied(applied);
    for (const key of this.#class(root.id).nodes) {
      const { shape } = this.#row(key);
      const renaming = shape.slots.composePartial(root.slots);
      yield applySlots(this.#language, shape.node, renaming);
    }
  }

  /**
   * The classes that changed since the last call, and every class above them, by leader id, each with how far above a
   * Change it is (0 for a class that changed). A rule that reads a class and what is at most d below it gives what it gave
   * Before in any class not within d of a change, so a runner need visit only these (as egglog's semi-naive evaluation
   * Matches only new facts).
   * @returns {ReadonlyMap<number, number>} The leaders and their distances.
   */
  public changedSince(): ReadonlyMap<number, number> {
    this.rebuild();
    const changed = [...this.#changed].map((id) => this.#leader(id).id);
    this.#changed.clear();
    return this.#withAbove(changed);
  }

  // The classes, at distance 0, and every class with a node that has one of them as a child, one further, by breadth.
  #withAbove(changed: readonly number[]): ReadonlyMap<number, number> {
    const distances = new Map<number, number>();
    let layer = [...new Set(changed)];
    for (let distance = 0; layer.length > 0; distance += 1) {
      for (const id of layer) { distances.set(id, distance); }
      layer = [...new Set(layer.flatMap((id) => this.#above(id)))].filter((id) => !distances.has(id));
    }
    return distances;
  }

  // The leaders of the classes with a node that has the class as a child.
  #above(id: number): readonly number[] {
    return [...this.#class(id).usages].flatMap((key) => {
      const row = this.hashcons.get(key);
      return row === undefined ? [] : [this.#leader(row.owner).id];
    });
  }

  #class(id: number): EClass {
    const entry = this.classes.at(id);
    if (entry?.id !== id) { throw new Error(`Unknown e-class ${id}`); }
    return entry;
  }

  #leader(id: number): AppliedId {
    const path: EClass[] = [];
    let entry = this.#class(id);
    while (entry.parent.id !== entry.id) {
      path.push(entry);
      entry = this.#class(entry.parent.id);
    }
    let leader = entry.parent;
    for (const ancestor of path.toReversed()) {
      leader = { id: leader.id, slots: leader.slots.composePartial(ancestor.parent.slots) };
      ancestor.parent = leader;
    }
    return leader;
  }

  public findApplied({ id, slots }: AppliedId): AppliedId {
    const leader = this.#leader(id);
    const applied = leader.slots.composePartial(slots);
    if (applied.size !== leader.slots.size) { throw new Error(`Missing slot in application of e-class ${id}`); }
    return { id: leader.id, slots: applied };
  }

  public equivalent(left: AppliedId, right: AppliedId): boolean {
    const first = this.findApplied(left);
    const second = this.findApplied(right);
    return first.id === second.id && first.slots.equals(second.slots);
  }

  #shape(node: Readonly<Node>): Shape<Node> {
    return weakShape(this.#language, mapChildren(this.#language, node, (child) => this.findApplied(child)));
  }

  #lookup(shape: Shape<Node>): AppliedId | undefined {
    const stored = this.hashcons.get(shape.key);
    if (stored === undefined) { return undefined; }
    const slots = stored.shape.slots.inverse().compose(shape.slots);
    return this.findApplied({ id: stored.owner, slots });
  }

  public lookup(node: Readonly<Node>): AppliedId | undefined {
    this.rebuild();
    return this.#lookup(this.#shape(node));
  }

  #index(owner: number, shape: Shape<Node>): void {
    this.#changed.add(owner);
    this.#class(owner).nodes.add(shape.key);
    this.hashcons.set(shape.key, { owner, shape });
    for (const { id } of childrenOf(this.#language, shape.node)) {
      this.#class(id).usages.add(shape.key);
    }
  }

  #remove({ owner, shape }: ENode<Node>): void {
    this.#changed.add(owner);
    this.#class(owner).nodes.delete(shape.key);
    this.hashcons.delete(shape.key);
    for (const { id } of childrenOf(this.#language, shape.node)) {
      this.#class(id).usages.delete(shape.key);
    }
  }

  public add(node: Readonly<Node>): AppliedId {
    this.rebuild();
    const shape = this.#shape(node);
    const existing = this.#lookup(shape);
    if (existing !== undefined) { return existing; }
    const renaming = shape.slots.mapValues(() => freshSlot());
    const id = this.#allocate(renaming.values());
    this.#index(id, { ...shape, slots: renaming });
    return { id, slots: renaming.inverse().compose(shape.slots) };
  }

  #allocate(originalSlots: SlotSet): number {
    const id = this.classes.length;
    const parent = { id, slots: SlotMap.identity(originalSlots) };
    this.classes.push({ id, originalSlots, nodes: new Set(), usages: new Set(), parent });
    return id;
  }

  #row(key: string): ENode<Node> {
    const row = this.hashcons.get(key);
    if (row === undefined) { throw new Error(`Missing hashcons entry ${key}`); }
    return row;
  }

  #touch(usages: Readonly<ReadonlySet<string>>): void {
    for (const key of usages) { this.pending.add(key); }
  }

  #shrink(id: number, keep: SlotSet): void {
    const entry = this.#class(id);
    this.#changed.add(id);
    entry.parent = { id, slots: entry.parent.slots.restrictKeys(keep) };
    this.#touch(entry.usages);
  }

  #shrinkInContext(ref: AppliedId, keep: SlotSet): boolean {
    if (ref.slots.size === keep.size) { return false; }
    this.#shrink(ref.id, ref.slots.inverse().restrictKeys(keep).values());
    return true;
  }

  #move(from: AppliedId, to: AppliedId): void {
    const source = this.#class(from.id);
    const target = this.#class(to.id);
    const intoSource = to.slots.compose(from.slots.inverse());
    this.#changed.add(source.id).add(target.id);
    source.parent = { id: target.id, slots: intoSource };
    this.#moveNodes(source.id, target.id, intoSource.inverse());
    source.nodes.clear();
    this.#touch(source.usages);
  }

  #moveNodes(from: number, to: number, intoTarget: Readonly<SlotMap>): void {
    const target = this.#class(to);
    for (const key of this.#class(from).nodes) {
      const { shape } = this.#row(key);
      const slots = shape.slots.mapValues((slot) => intoTarget.get(slot) ?? freshSlot());
      this.hashcons.set(key, { owner: to, shape: { ...shape, slots } });
      target.nodes.add(key);
    }
  }

  #merge(first: AppliedId, second: AppliedId): boolean {
    if (first.id === second.id) { return false; }
    const left = this.#class(first.id);
    const right = this.#class(second.id);
    if (left.nodes.size + left.usages.size < right.nodes.size + right.usages.size) { this.#move(first, second); }
    else { this.#move(second, first); }
    return true;
  }

  // Assert an equality and queue affected parents for rebuild.
  // Permutations of the same slot set within one class leave the graph unchanged.
  public union(left: AppliedId, right: AppliedId): boolean {
    this.#version += 1;
    let changed = false;
    for (;;) {
      const first = this.findApplied(left);
      const second = this.findApplied(right);
      const shared = intersect(first.slots.values(), second.slots.values());
      if (!this.#shrinkInContext(first, shared) && !this.#shrinkInContext(second, shared)) {
        return this.#merge(first, second) || changed;
      }
      changed = true;
    }
  }

  // A shrink can rename a child that is this node's own class, so the shape is recomputed after it.
  #reshape(parent: AppliedId, node: Readonly<Node>, before: Shape<Node>): Shape<Node> {
    const shrunk = this.#shrinkInContext(parent, intersect(parent.slots.keys(), before.slots.values()));
    return shrunk ? this.#shape(node) : before;
  }

  #repair(key: string): void {
    const entry = this.#row(key);
    const node = applySlots(this.#language, entry.shape.node, entry.shape.slots);
    const before = this.#shape(node);
    this.#remove(entry);
    const { parent } = this.#class(entry.owner);
    const shape = this.#reshape(parent, node, before);
    const existing = this.#lookup(shape);
    if (existing === undefined) { this.#index(entry.owner, shape); }
    else { this.union(parent, existing); }
  }

  public rebuild(): void {
    if (this.pending.size > 0) { this.#version += 1; }
    for (const key of this.pending) {
      this.pending.delete(key);
      this.#repair(key);
    }
  }

  public extract(root: AppliedId, cost: CostFunction<Node> = astSize): RecExpr<Node> {
    this.rebuild();
    const extraction = new Extraction(this.#language, cost);
    for (const entry of this.hashcons.values()) {
      const { shape, owner } = entry;
      extraction.add(owner, applySlots(this.#language, shape.node, shape.slots));
    }
    return extraction.extract(this.findApplied(root));
  }
}

export type { CostFunction } from "#src/egraph/extract.ts";
export type { AppliedId, Language, NodeVisitor, RecExpr } from "#src/egraph/language.ts";
export type { Slot } from "#src/egraph/slot.ts";
export { astSize } from "#src/egraph/extract.ts";
export { SlotMap, freshSlot } from "#src/egraph/slot.ts";
export { EGraph };

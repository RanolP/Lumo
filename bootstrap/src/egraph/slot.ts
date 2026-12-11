// Strings name caller-provided slots. Fresh symbols cannot collide with those names.
type Slot = string | symbol;
type SlotSet = Readonly<ReadonlySet<Slot>>;

const freshSlot = (): symbol => Symbol("slot");

const subsetOf = (left: SlotSet, right: SlotSet): boolean => [...left].every((slot) => right.has(slot));

const intersect = (left: SlotSet, right: SlotSet): SlotSet => new Set([...left].filter((slot) => right.has(slot)));

// A finite bijection between two sets of slots. Iteration preserves input order.
class SlotMap {
  readonly #entries: ReadonlyMap<Slot, Slot>;

  public constructor(entries: Readonly<Iterable<readonly [Slot, Slot]>> = []) {
    const mapped = new Map<Slot, Slot>();
    const seen = new Set<Slot>();
    for (const [from, to] of entries) {
      if (mapped.has(from) || seen.has(to)) {
        throw new Error(`Slot map is not bijective at ${String(from)} → ${String(to)}`);
      }
      mapped.set(from, to);
      seen.add(to);
    }
    this.#entries = mapped;
  }

  public static identity(slots: Readonly<Iterable<Slot>>): SlotMap {
    return new SlotMap(Array.from(slots, (slot) => [slot, slot]));
  }

  public get size(): number { return this.#entries.size; }

  public get(slot: Slot): Slot | undefined { return this.#entries.get(slot); }

  public keys(): SlotSet { return new Set(this.#entries.keys()); }

  public values(): SlotSet { return new Set(this.#entries.values()); }

  public entries(): MapIterator<readonly [Slot, Slot]> { return this.#entries.entries(); }

  public equals(other: Readonly<SlotMap>): boolean {
    return this.size === other.size && [...this.entries()].every(([from, to]) => other.get(from) === to);
  }

  public inverse(): SlotMap {
    return new SlotMap(Array.from(this.entries(), ([from, to]) => [to, from]));
  }

  // Composition follows the direction of a renaming: first this, then next.
  public compose(next: Readonly<SlotMap>): SlotMap {
    if (this.size !== next.size || !subsetOf(this.values(), next.keys())) {
      throw new Error("Slot map composition requires matching intermediate slots");
    }
    return this.composePartial(next);
  }

  // Retired parameters disappear when the next map has no entry for them.
  public composePartial(next: Readonly<SlotMap>): SlotMap {
    const result: [Slot, Slot][] = [];
    for (const [from, via] of this.entries()) {
      const to = next.get(via);
      if (to !== undefined) { result.push([from, to]); }
    }
    return new SlotMap(result);
  }

  public mapValues(rename: (slot: Slot) => Slot): SlotMap {
    return new SlotMap(Array.from(this.entries(), ([from, to]) => [from, rename(to)]));
  }

  public restrictKeys(keep: SlotSet): SlotMap {
    return new SlotMap([...this.entries()].filter(([from]) => keep.has(from)));
  }
}

export type { Slot, SlotSet };
export { SlotMap, freshSlot, intersect, subsetOf };

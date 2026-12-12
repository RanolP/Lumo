// Strings name caller-provided slots. Fresh symbols cannot collide with those names.
type Slot = string | symbol;
type SlotSet = Readonly<ReadonlySet<Slot>>;

const freshSlot = (): symbol => Symbol("slot");

const subsetOf = (left: SlotSet, right: SlotSet): boolean => [...left].every((slot) => right.has(slot));

const intersect = (left: SlotSet, right: SlotSet): SlotSet => new Set([...left].filter((slot) => right.has(slot)));

// Only this module holds the token, so a map passed with it is one this module built as a bijection and is not checked
// Again. The e-graph builds slot maps in its innermost loops, where the check and the copy dominated optimization time.
// A WeakSet of such maps cost more than the check: its ephemerons slowed every collection.
const bijective: unique symbol = Symbol("bijective");

const checked = (entries: Readonly<Iterable<readonly [Slot, Slot]>>): ReadonlyMap<Slot, Slot> => {
  const mapped = new Map<Slot, Slot>();
  const seen = new Set<Slot>();
  for (const [from, to] of entries) {
    if (mapped.has(from) || seen.has(to)) {
      throw new Error(`Slot map is not bijective at ${String(from)} → ${String(to)}`);
    }
    mapped.set(from, to);
    seen.add(to);
  }
  return mapped;
};

// A finite bijection between two sets of slots. Iteration preserves input order.
class SlotMap {
  readonly #entries: ReadonlyMap<Slot, Slot>;

  public constructor(entries: Readonly<Iterable<readonly [Slot, Slot]>> = [], proof?: typeof bijective) {
    this.#entries = proof === bijective && entries instanceof Map ? entries : checked(entries);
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
    const inverted = new Map<Slot, Slot>();
    for (const [from, to] of this.#entries) { inverted.set(to, from); }
    return new SlotMap(inverted, bijective);
  }

  // Composition follows the direction of a renaming: first this, then next.
  public compose(next: Readonly<SlotMap>): SlotMap {
    if (this.size !== next.size || !subsetOf(this.values(), next.keys())) {
      throw new Error("Slot map composition requires matching intermediate slots");
    }
    return this.composePartial(next);
  }

  // Retired parameters disappear when the next map has no entry for them.
  // Two bijections compose to a bijection, so the result skips the check.
  public composePartial(next: Readonly<SlotMap>): SlotMap {
    const result = new Map<Slot, Slot>();
    for (const [from, via] of this.#entries) {
      const to = next.get(via);
      if (to !== undefined) { result.set(from, to); }
    }
    return new SlotMap(result, bijective);
  }

  // The rename need not be injective, so the result is checked as it is built.
  public mapValues(rename: (slot: Slot) => Slot): SlotMap {
    const mapped = new Map<Slot, Slot>();
    const seen = new Set<Slot>();
    for (const [from, value] of this.#entries) {
      const to = rename(value);
      if (seen.has(to)) { throw new Error(`Slot map is not bijective at ${String(from)} → ${String(to)}`); }
      mapped.set(from, to);
      seen.add(to);
    }
    return new SlotMap(mapped, bijective);
  }

  public restrictKeys(keep: SlotSet): SlotMap {
    const kept = new Map<Slot, Slot>();
    for (const [from, to] of this.#entries) {
      if (keep.has(from)) { kept.set(from, to); }
    }
    return new SlotMap(kept, bijective);
  }
}

export type { Slot, SlotSet };
export { SlotMap, freshSlot, intersect, subsetOf };

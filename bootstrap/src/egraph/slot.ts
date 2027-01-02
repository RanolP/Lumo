// Strings name caller-provided slots. Fresh symbols cannot collide with those names.
type Slot = string | symbol;
type SlotSet = Readonly<ReadonlySet<Slot>>;

const freshSlot = (): symbol => Symbol("slot");

const subsetOf = (left: SlotSet, right: SlotSet): boolean => [...left].every((slot) => right.has(slot));

const intersect = (left: SlotSet, right: SlotSet): SlotSet => new Set([...left].filter((slot) => right.has(slot)));

// A map this small is searched in its arrays; a larger one builds an index on its first lookup.
const scanned = 8;

const notBijective = (from: Slot, to: Slot): Error => new Error(`Slot map is not bijective at ${String(from)} → ${String(to)}`);

// A finite bijection between two sets of slots. Iteration preserves input order. Most maps hold a few slots and are read
// Once or twice, so a map keeps its pairs in two arrays and builds a Map or a Set only when it is asked for one.
class SlotMap {
  static readonly #empty = new SlotMap([], []);
  readonly #from: readonly Slot[];
  readonly #to: readonly Slot[];
  #index: ReadonlyMap<Slot, Slot> | undefined;
  #keys: SlotSet | undefined;
  #values: SlotSet | undefined;
  #identity: boolean | undefined;

  // Only this class builds a map from arrays, so the arrays are a bijection it made and are not checked again: the
  // E-graph builds slot maps in its innermost loops, where the check and the copy dominated optimization time.
  private constructor(from: readonly Slot[], to: readonly Slot[]) {
    this.#from = from;
    this.#to = to;
  }

  // The map of the pairs, which must be a bijection.
  public static of(entries: Readonly<Iterable<readonly [Slot, Slot]>> = []): SlotMap {
    const [from, to]: [Slot[], Slot[]] = [[], []];
    const [mapped, seen] = [new Set<Slot>(), new Set<Slot>()];
    for (const [key, value] of entries) {
      if (mapped.has(key) || seen.has(value)) { throw notBijective(key, value); }
      mapped.add(key);
      seen.add(value);
      from.push(key);
      to.push(value);
    }
    return from.length === 0 ? SlotMap.#empty : new SlotMap(from, to);
  }

  public static identity(slots: Readonly<Iterable<Slot>>): SlotMap {
    const from = [...slots];
    const map = from.length === 0 ? SlotMap.#empty : new SlotMap(from, from);
    map.#identity = true;
    return map;
  }

  public get size(): number { return this.#from.length; }

  public get(slot: Slot): Slot | undefined {
    if (this.#from.length <= scanned) {
      const at = this.#from.indexOf(slot);
      return at === -1 ? undefined : this.#to[at];
    }
    this.#index ??= new Map(this.#from.map((key, at) => [key, this.#to[at] ?? key]));
    return this.#index.get(slot);
  }

  // The keys in order, as the map holds them.
  public keyList(): readonly Slot[] { return this.#from; }

  // The values in the order of their keys.
  public valueList(): readonly Slot[] { return this.#to; }

  public keys(): SlotSet {
    this.#keys ??= new Set(this.#from);
    return this.#keys;
  }

  public values(): SlotSet {
    this.#values ??= new Set(this.#to);
    return this.#values;
  }

  public *entries(): Generator<readonly [Slot, Slot]> {
    for (const [at, from] of this.#from.entries()) { yield [from, this.#to[at] ?? from]; }
  }

  public equals(other: Readonly<SlotMap>): boolean {
    if (other === this) { return true; }
    return this.size === other.size && this.#from.every((from, at) => other.get(from) === this.#to[at]);
  }

  public inverse(): SlotMap {
    const inverted = new SlotMap(this.#to, this.#from);
    inverted.#identity = this.#identity;
    return inverted;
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
    // An identity followed by a map of the same slots in the same order is that map.
    const keys = next.keyList();
    if (this.#isIdentity() && keys.length === this.#from.length && keys.every((slot, at) => slot === this.#from[at])) { return new SlotMap(keys, next.valueList()); }
    const [from, to]: [Slot[], Slot[]] = [[], []];
    for (const [at, key] of this.#from.entries()) {
      const mapped = next.get(this.#to[at] ?? key);
      if (mapped !== undefined) {
        from.push(key);
        to.push(mapped);
      }
    }
    return from.length === 0 ? SlotMap.#empty : new SlotMap(from, to);
  }

  // The rename need not be injective, so the result is checked as it is built.
  public mapValues(rename: (slot: Slot) => Slot): SlotMap {
    if (this.#from.length === 0) { return this; }
    const to = this.#to.map((slot) => rename(slot));
    const distinct = to.length <= scanned ? to.every((slot, index) => to.indexOf(slot) === index) : new Set(to).size === to.length;
    if (!distinct) {
      const at = to.findIndex((slot, index) => to.indexOf(slot) !== index);
      throw notBijective(this.#from[at] ?? "", to[at] ?? "");
    }
    return new SlotMap(this.#from, to);
  }

  public restrictKeys(keep: SlotSet): SlotMap {
    const [from, to]: [Slot[], Slot[]] = [[], []];
    for (const [at, key] of this.#from.entries()) {
      if (keep.has(key)) {
        from.push(key);
        to.push(this.#to[at] ?? key);
      }
    }
    return from.length === this.#from.length ? this : new SlotMap(from, to);
  }

  #isIdentity(): boolean {
    this.#identity ??= this.#from.every((slot, at) => slot === this.#to[at]);
    return this.#identity;
  }
}

export type { Slot, SlotSet };
export { SlotMap, freshSlot, intersect, subsetOf };

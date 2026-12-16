// Hash-consing: a structure the compiler compares by number is spelled by its kind and its parts, each part a name or
// The number of a structure, and one table gives each spelling one number, so one number is one structure. Numbers
// Depend on the order structures are first met, so they order nothing that is emitted.

type Part = number | string;

class Interning {
  readonly #ids = new Map<string, number>();

  // The number of a spelling, a new number for a spelling not seen before.
  public id(spelling: string): number {
    const id = this.#ids.get(spelling) ?? this.#ids.size;
    this.#ids.set(spelling, id);
    return id;
  }
}

const interning = new Interning();

// The number of the structure of the kind with the parts.
const structureId = (kind: string, parts: readonly Part[]): number => interning.id(`${kind}${JSON.stringify(parts)}`);

export type { Part };
export { structureId };

import type { DataDeclaration, Sort, Variant } from "#src/lumo/solver/syntax.ts";

// A variant still waiting for this many of its fields' types to qualify.
interface Waiting { readonly data: string; fields: number }

interface Property {
  // Whether a field of this sort, which is no data, leaves its variant able to qualify.
  readonly allows: (sort: Sort) => boolean;
  // How many variants of a data must qualify for the data to.
  readonly needed: (data: DataDeclaration) => number;
}

// The least set of data types with a property that a variant has when all its fields' types do, and a type when enough of
// Its variants do. Each field is looked at once, however the types refer to one another.
class FixedPoint {
  readonly #missing = new Map<string, number>();
  readonly #dependents = new Map<string, Waiting[]>();
  readonly #found: string[] = [];

  public constructor(declarations: readonly DataDeclaration[], { allows, needed }: Property) {
    for (const data of declarations) {
      this.#missing.set(data.name, needed(data));
      if (needed(data) === 0) { this.#found.push(data.name); }
    }
    for (const data of declarations) {
      for (const variant of data.variants) { this.#wait(data.name, variant, allows); }
    }
    this.#spread();
  }

  // Follows each type found to the variants that waited for it.
  #spread(): void {
    for (const name of this.#found) {
      for (const waiting of this.#dependents.get(name) ?? []) {
        waiting.fields -= 1;
        if (waiting.fields === 0) { this.#qualify(waiting.data); }
      }
    }
  }

  public get names(): ReadonlySet<string> { return new Set(this.#found); }

  #wait(data: string, { fields }: Variant, allows: Property["allows"]): void {
    const others = fields.filter(({ sort }) => !allows(sort)).map(({ sort }) => sort);
    if (!others.every((sort) => sort.kind === "data")) { return; }
    const waiting = { data, fields: others.length };
    if (waiting.fields === 0) { this.#qualify(data); }
    for (const { name } of others) {
      const dependents = this.#dependents.get(name) ?? [];
      dependents.push(waiting);
      this.#dependents.set(name, dependents);
    }
  }

  // Counts one variant of the type as qualified.
  #qualify(data: string): void {
    const before = this.#missing.get(data);
    if (before === undefined) { throw new Error(`data ${data} has no count of missing variants`); }
    const missing = before - 1;
    this.#missing.set(data, missing);
    if (missing === 0) { this.#found.push(data); }
  }
}

export { FixedPoint };

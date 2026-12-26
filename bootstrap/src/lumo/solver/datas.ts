import type { DataDeclaration, Field, Variant, VariantReference } from "#src/lumo/solver/syntax.ts";

const illSorted = (message: string): never => { throw new Error(`ill-sorted solver input: ${message}`); };

const distinct = (named: readonly { readonly name: string }[], what: string): void => {
  if (new Set(named.map(({ name }) => name)).size !== named.length) { illSorted(`a ${what} is declared twice`); }
};

// The declared data sorts of one problem.
class Datas {
  readonly #declared = new Map<string, DataDeclaration>();
  readonly #finite = new Map<string, boolean>();

  public constructor(declarations: readonly DataDeclaration[]) {
    distinct(declarations, "data");
    for (const data of declarations) {
      distinct(data.variants, `variant of ${data.name}`);
      for (const variant of data.variants) { distinct(variant.fields, `field of ${data.name}.${variant.name}`); }
      this.#declared.set(data.name, data);
    }
    for (const { variants } of declarations) {
      for (const { sort } of variants.flatMap((variant) => variant.fields)) {
        if (sort.kind === "data") { this.get(sort.name); }
      }
    }
  }

  public get(name: string): DataDeclaration {
    return this.#declared.get(name) ?? illSorted(`data ${name} is not declared`);
  }

  public variant({ data, variant }: VariantReference): Variant {
    return this.get(data).variants.find(({ name }) => name === variant) ?? illSorted(`${data} has no variant ${variant}`);
  }

  public field(reference: VariantReference, name: string): Field {
    return this.variant(reference).fields.find((field) => field.name === name) ?? illSorted(`${reference.data}.${reference.variant} has no field ${name}`);
  }

  // Whether the data sort has finitely many values: it holds no int, opaque value or itself.
  public isFinite(name: string, within: Readonly<ReadonlySet<string>> = new Set()): boolean {
    const known = this.#finite.get(name);
    if (known !== undefined) { return known; }
    if (within.has(name)) { return false; }
    const inner = new Set([...within, name]);
    const finite = this.get(name).variants.every(({ fields }) => fields.every(({ sort }) =>
      sort.kind === "bool" || (sort.kind === "data" && this.isFinite(sort.name, inner))));
    if (within.size === 0) { this.#finite.set(name, finite); }
    return finite;
  }
}

export { Datas, illSorted };

import type { DataDeclaration, Field, Variant, VariantReference } from "#src/lumo/solver/syntax.ts";
import { FixedPoint } from "#src/lumo/solver/fixed-point.ts";

const illSorted = (message: string): never => { throw new Error(`ill-sorted solver input: ${message}`); };

const byName = <Named extends { readonly name: string }>(named: readonly Named[], what: string): ReadonlyMap<string, Named> => {
  const found = new Map(named.map((each) => [each.name, each]));
  if (found.size !== named.length) { illSorted(`a ${what} is declared twice`); }
  return found;
};

interface Member { readonly field: Field; readonly index: number }
interface Shape { readonly variant: Variant; readonly members: ReadonlyMap<string, Member> }

const shapeOf = (variant: Variant, data: string): Shape => {
  const fields = byName(variant.fields, `field of ${data}.${variant.name}`);
  return { variant, members: new Map(Array.from(fields.values(), (field, index) => [field.name, { field, index }])) };
};

// The declared data sorts of one problem.
//
// A type without a value, such as one without variants or a struct that holds itself, is still given to terms: a field of
// A variant a value is not has the field's type whether or not that has values. Such a term stands for nothing, so no
// Rule may say which variant it is.
class Datas {
  readonly #declared: ReadonlyMap<string, DataDeclaration>;
  readonly #shapes: ReadonlyMap<string, ReadonlyMap<string, Shape>>;
  readonly #finite: ReadonlySet<string>;
  readonly #inhabited: ReadonlySet<string>;

  public constructor(declarations: readonly DataDeclaration[]) {
    this.#declared = byName(declarations, "data");
    this.#shapes = new Map(declarations.map(({ name, variants }) =>
      [name, new Map(Array.from(byName(variants, `variant of ${name}`).values(), (variant) => [variant.name, shapeOf(variant, name)]))]));
    for (const { sort } of declarations.flatMap(({ variants }) => variants.flatMap((variant) => variant.fields))) {
      if (sort.kind === "data") { this.get(sort.name); }
    }
    this.#finite = new FixedPoint(declarations, { allows: (sort): boolean => sort.kind === "bool", needed: ({ variants }): number => variants.length }).names;
    this.#inhabited = new FixedPoint(declarations, { allows: (sort): boolean => sort.kind !== "data", needed: (): number => 1 }).names;
  }

  public get(name: string): DataDeclaration {
    return this.#declared.get(name) ?? illSorted(`data ${name} is not declared`);
  }

  #shape({ data, variant }: VariantReference): Shape {
    this.get(data);
    return this.#shapes.get(data)?.get(variant) ?? illSorted(`${data} has no variant ${variant}`);
  }

  public variant(reference: VariantReference): Variant {
    return this.#shape(reference).variant;
  }

  public field(reference: VariantReference, name: string): Member {
    return this.#shape(reference).members.get(name) ?? illSorted(`${reference.data}.${reference.variant} has no field ${name}`);
  }

  // Whether the data sort has finitely many values: it holds no int, opaque value or itself.
  public isFinite(name: string): boolean {
    return this.#finite.has(name);
  }

  // Whether the data sort has a value: some variant's fields all have types that do.
  public isInhabited(name: string): boolean {
    return this.#inhabited.has(name);
  }
}

export { Datas, illSorted };

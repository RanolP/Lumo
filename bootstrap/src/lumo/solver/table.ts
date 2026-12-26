import type { Sort, VariantReference } from "#src/lumo/solver/syntax.ts";
import { one, zero } from "#src/lumo/solver/integer.ts";
import { shape, variable } from "#src/lumo/solver/linear.ts";
import type { Datas } from "#src/lumo/solver/datas.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import { boolSort } from "#src/lumo/solver/check.ts";

type Role =
  | { readonly kind: "plain" }
  | (VariantReference & { readonly kind: "construct" })
  | (VariantReference & { readonly kind: "select"; readonly index: number });

interface Description {
  // Nodes with the same symbol and equal arguments are equal.
  readonly symbol: string;
  readonly args: readonly number[];
  readonly sort: Sort;
  readonly role: Role;
  // For an int node standing for a sum: that sum, over nodes that have no definition.
  readonly definition?: Linear;
}

interface Node extends Description { readonly id: number }

const plain: Role = { kind: "plain" };
const trueNode = 0;
const falseNode = 1;
// The function a product of two unknowns applies. It commutes.
const productSymbol = "product";

// Every term of a problem as a node, each distinct term once. A node means something in every model, so one that a
// Single branch of the search needed does no harm in the others.
class Table {
  readonly #nodes: Node[] = [];
  readonly #ids = new Map<string, number>();
  public readonly datas: Readonly<Datas>;

  public constructor(datas: Readonly<Datas>) {
    this.datas = datas;
    for (const symbol of ["true", "false"]) { this.intern({ symbol, args: [], sort: boolSort, role: plain }); }
  }

  public get nodes(): readonly Node[] { return this.#nodes; }

  public node(id: number): Node { return this.#nodes[id]; }

  public intern(description: Description): number {
    const key = JSON.stringify([description.symbol, description.args]);
    const known = this.#ids.get(key);
    if (known !== undefined) { return known; }
    const id = this.#nodes.length;
    this.#nodes.push({ ...description, id });
    this.#ids.set(key, id);
    return id;
  }

  // The node whose value is the sum.
  public sum(linear: Linear): number {
    const [first] = linear.coefficients;
    if (linear.coefficients.size === 1 && linear.constant === zero && first[1] === one) { return first[0]; }
    return this.intern({ symbol: `sum ${shape(linear)} ${linear.constant}`, args: [], sort: { kind: "int" }, role: plain, definition: linear });
  }

  public linear(id: number): Linear {
    return this.#nodes[id].definition ?? variable(id);
  }

  public construct({ data, variant }: VariantReference, args: readonly number[]): number {
    return this.intern({ symbol: JSON.stringify(["construct", data, variant]), args, sort: { kind: "data", name: data }, role: { kind: "construct", data, variant } });
  }

  public select(reference: VariantReference, index: number, arg: number): number {
    const { data, variant } = reference;
    const { sort } = this.datas.variant(reference).fields[index];
    return this.intern({ symbol: JSON.stringify(["select", data, variant, index]), args: [arg], sort, role: { kind: "select", data, variant, index } });
  }

  // The variant built from the node's own fields, which equals the node exactly when the node is of that variant.
  public expand(reference: VariantReference, id: number): number {
    const { fields } = this.datas.variant(reference);
    return this.construct(reference, fields.map((_field, index) => this.select(reference, index, id)));
  }
}

export { falseNode, plain, productSymbol, Table, trueNode };
export type { Node };

import { add, constant, scale, subtract } from "#src/lumo/solver/linear.ts";
import { all, any, equal, nonnegative } from "#src/lumo/solver/formula.ts";
import { falseNode, plain, productSymbol, trueNode } from "#src/lumo/solver/table.ts";
import { minusOne, one } from "#src/lumo/solver/integer.ts";
import type { Formula } from "#src/lumo/solver/formula.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import type { Table } from "#src/lumo/solver/table.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { boolSort } from "#src/lumo/solver/check.ts";

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

const not = (arg: Term): Term => ({ kind: "not", arg });

// Turns checked terms into nodes and formulas.
class Lowering {
  readonly #table: Readonly<Table>;
  // What holds by the meaning of the nodes made so far, to be assumed with the facts.
  readonly #definitions: Formula[] = [];
  readonly #defined = new Set<number>();

  readonly #rank: (term: Term) => number;

  public constructor(table: Readonly<Table>, rank: (term: Term) => number) {
    this.#table = table;
    this.#rank = rank;
  }

  public get definitions(): readonly Formula[] { return this.#definitions; }

  public formula(term: Term, positive: boolean): Formula {
    if (term.kind === "bool") { return term.value === positive ? all([]) : any([]); }
    if (term.kind === "not") { return this.formula(term.arg, !positive); }
    if (term.kind === "and" || term.kind === "or") { return ((term.kind === "and") === positive ? all : any)(term.args.map((arg) => this.formula(arg, positive))); }
    if (term.kind === "implies") { return this.formula({ kind: "or", args: [not(term.left), term.right] }, positive); }
    return this.#atom(term, positive);
  }

  #atom(term: Term, positive: boolean): Formula {
    if (term.kind === "less" || term.kind === "atMost") { return this.#comparison(term, positive); }
    if (term.kind === "equal") { return this.#equality(term, positive); }
    return term.kind === "is" ? this.#test(term, positive) : equal(this.#node(term), positive ? trueNode : falseNode);
  }

  // Left <= right is right - left >= 0, left < right is right - left - 1 >= 0, and their negations swap the sides.
  #comparison({ kind, left, right }: Of<"atMost" | "less">, positive: boolean): Formula {
    const difference = subtract(this.#linear(right), this.#linear(left));
    const strict = (kind === "less") === positive;
    const oriented = positive ? difference : scale(difference, minusOne);
    return nonnegative(strict ? subtract(oriented, constant(one)) : oriented);
  }

  #equality({ left, right }: Of<"equal">, positive: boolean): Formula {
    if (this.#isBool(left)) {
      const sides = (leftHolds: boolean): Formula => all([this.formula(left, leftHolds), this.formula(right, leftHolds === positive)]);
      return any([sides(true), sides(false)]);
    }
    return { kind: positive ? "equal" : "differ", left: this.#node(left), right: this.#node(right) };
  }

  #isBool(term: Term): boolean {
    if (term.kind === "apply") { return term.sort.kind === "bool"; }
    if (term.kind === "field") { return this.#table.datas.field(term, term.field).sort.kind === "bool"; }
    return ["bool", "not", "and", "or", "implies", "less", "atMost", "equal", "is"].includes(term.kind);
  }

  #test(term: Of<"is">, positive: boolean): Formula {
    const node = this.#node(term.arg);
    return positive ? equal(node, this.#table.expand(term, node)) : { kind: "excludes", node, variant: term.variant };
  }

  #linear(term: Term): Linear {
    if (term.kind === "int") { return constant(term.value); }
    if (term.kind === "add") { return add(this.#linear(term.left), this.#linear(term.right)); }
    if (term.kind === "subtract") { return subtract(this.#linear(term.left), this.#linear(term.right)); }
    if (term.kind === "multiply") { return this.#product(this.#linear(term.left), this.#linear(term.right)); }
    return this.#table.linear(this.#node(term));
  }

  // Linear when a side is a constant. Otherwise an uninterpreted function of the two factors.
  #product(left: Linear, right: Linear): Linear {
    if (left.coefficients.size === 0) { return scale(right, left.constant); }
    if (right.coefficients.size === 0) { return scale(left, right.constant); }
    const args = [this.#table.sum(left), this.#table.sum(right)];
    return this.#table.linear(this.#table.intern({ symbol: productSymbol, args, sort: { kind: "int" }, role: plain }));
  }

  #node(term: Term): number {
    if (term.kind === "int" || term.kind === "add" || term.kind === "subtract" || term.kind === "multiply") { return this.#table.sum(this.#linear(term)); }
    if (term.kind === "apply" || term.kind === "construct" || term.kind === "field") { return this.#datum(this.#application(term)); }
    if (term.kind === "bool") { return term.value ? trueNode : falseNode; }
    return this.#proxy(term);
  }

  #application(term: Of<"apply"> | Of<"construct"> | Of<"field">): number {
    if (term.kind === "field") { return this.#field(term); }
    const args = term.args.map((arg) => this.#node(arg));
    if (term.kind === "construct") { return this.#table.construct(term, args); }
    return this.#table.intern({ symbol: JSON.stringify(["apply", term.symbol]), args, sort: term.sort, role: plain });
  }

  #field(term: Of<"field">): number {
    const index = this.#table.datas.variant(term).fields.findIndex(({ name }) => name === term.field);
    return this.#table.select(term, index, this.#node(term.arg));
  }

  // A value of a struct, or of an enum with one variant, is what rebuilding it from its fields gives.
  #datum(node: number): number {
    const { sort } = this.#table.node(node);
    if (sort.kind !== "data" || this.#defined.has(node)) { return node; }
    this.#defined.add(node);
    const { variants } = this.#table.datas.get(sort.name);
    if (variants.length === 1) { this.#definitions.push(equal(node, this.#table.expand({ data: sort.name, variant: variants[0].name }, node))); }
    return node;
  }

  // A compound bool used as a value: a node that is true exactly when the formula holds.
  #proxy(term: Term): number {
    const node = this.#table.intern({ symbol: `formula ${this.#rank(term)}`, args: [], sort: boolSort, role: plain });
    if (!this.#defined.has(node)) {
      this.#defined.add(node);
      const as = (holds: boolean): Formula => all([equal(node, holds ? trueNode : falseNode), this.formula(term, holds)]);
      this.#definitions.push(any([as(true), as(false)]));
    }
    return node;
  }
}

export { Lowering };

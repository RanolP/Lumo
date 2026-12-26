import { add, constant, scale, subtract } from "#src/lumo/solver/linear.ts";
import { all, any, equal, nonnegative } from "#src/lumo/solver/formula.ts";
import { falseNode, plain, productSymbol, trueNode } from "#src/lumo/solver/table.ts";
import { minusOne, one } from "#src/lumo/solver/integer.ts";
import type { Budget } from "#src/lumo/solver/budget.ts";
import type { Formula } from "#src/lumo/solver/formula.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import type { Shared } from "#src/lumo/solver/share.ts";
import type { Table } from "#src/lumo/solver/table.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { boolSort } from "#src/lumo/solver/check.ts";

// For charging the size of a number.
const hexadecimal = 16;
const digitsPerWord = 16;

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

// The words of 64 bits a sum's numbers fill, which is what making it costs.
const weigh = ({ coefficients, constant: offset }: Linear): number => {
  let words = 0;
  for (const value of [offset, ...coefficients.values()]) { words += Math.ceil(value.toString(hexadecimal).length / digitsPerWord); }
  return words;
};

// Turns checked, shared terms into nodes and formulas, each term once.
class Lowering {
  readonly #table: Readonly<Table>;
  readonly #shared: Pick<Shared, "rank" | "uses">;
  readonly #budget: Readonly<Budget>;
  // What holds by the meaning of the nodes made so far, to be assumed with the facts.
  readonly #definitions: Formula[] = [];
  readonly #defined = new Set<number>();
  readonly #asserted = new Map<Term, Formula>();
  readonly #denied = new Map<Term, Formula>();
  readonly #nodes = new Map<Term, number>();
  readonly #linears = new Map<Term, Linear>();

  public constructor(table: Readonly<Table>, shared: Pick<Shared, "rank" | "uses">, budget: Readonly<Budget>) {
    this.#table = table;
    this.#shared = shared;
    this.#budget = budget;
  }

  public get definitions(): readonly Formula[] { return this.#definitions; }

  // A formula over other formulas that stands in several places is named rather than written out in each, or formulas
  // Used twice at every level would double at every level.
  public formula(term: Term, positive: boolean): Formula {
    const made = positive ? this.#asserted : this.#denied;
    const formula = made.get(term) ?? (this.#shared.uses(term) > 1 && this.#isCompound(term) ? this.#named(term, positive) : this.#expand(term, positive));
    made.set(term, formula);
    return formula;
  }

  #named(term: Term, positive: boolean): Formula {
    return equal(this.#proxy(term), positive ? trueNode : falseNode);
  }

  #isCompound(term: Term): boolean {
    if (term.kind === "not") { return this.#isCompound(term.arg); }
    return term.kind === "and" || term.kind === "or" || term.kind === "implies" || (term.kind === "equal" && this.#isBool(term.left));
  }

  #expand(term: Term, positive: boolean): Formula {
    if (term.kind === "bool") { return term.value === positive ? all([]) : any([]); }
    if (term.kind === "not") { return this.formula(term.arg, !positive); }
    if (term.kind === "and" || term.kind === "or") { return ((term.kind === "and") === positive ? all : any)(term.args.map((arg) => this.formula(arg, positive))); }
    if (term.kind === "implies") { return (positive ? any : all)([this.formula(term.left, !positive), this.formula(term.right, positive)]); }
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
    this.#budget.spend(weigh(oriented));
    return nonnegative(strict ? subtract(oriented, constant(one)) : oriented);
  }

  // "If and only if" mentions each side both ways, so a side that is itself over formulas is named, or nesting would
  // Double the whole at every level.
  #equality({ left, right }: Of<"equal">, positive: boolean): Formula {
    if (this.#isBool(left)) {
      const side = (term: Term, holds: boolean): Formula => this.#isCompound(term) ? this.#named(term, holds) : this.formula(term, holds);
      const sides = (leftHolds: boolean): Formula => all([side(left, leftHolds), side(right, leftHolds === positive)]);
      return any([sides(true), sides(false)]);
    }
    return { kind: positive ? "equal" : "differ", left: this.#node(left), right: this.#node(right) };
  }

  #isBool(term: Term): boolean {
    if (term.kind === "apply") { return term.sort.kind === "bool"; }
    if (term.kind === "field") { return this.#table.datas.field(term, term.field).field.sort.kind === "bool"; }
    return ["bool", "not", "and", "or", "implies", "less", "atMost", "equal", "is"].includes(term.kind);
  }

  #test(term: Of<"is">, positive: boolean): Formula {
    const node = this.#node(term.arg);
    return positive ? equal(node, this.#table.expand(term, node)) : { kind: "excludes", node, variant: term.variant };
  }

  #linear(term: Term): Linear {
    const linear = this.#linears.get(term) ?? this.#combine(term);
    this.#linears.set(term, linear);
    return linear;
  }

  #combine(term: Term): Linear {
    if (term.kind === "int") { return constant(term.value); }
    if (term.kind !== "add" && term.kind !== "subtract" && term.kind !== "multiply") { return this.#table.linear(this.#node(term)); }
    const [left, right] = [this.#linear(term.left), this.#linear(term.right)];
    const operation = { add, subtract, multiply: (first: Linear, second: Linear): Linear => this.#product(first, second) }[term.kind];
    const combined = operation(left, right);
    this.#budget.spend(weigh(combined));
    return combined;
  }

  // Linear when a side is a constant. Otherwise an uninterpreted function of the two factors.
  #product(left: Linear, right: Linear): Linear {
    if (left.coefficients.size === 0) { return scale(right, left.constant); }
    if (right.coefficients.size === 0) { return scale(left, right.constant); }
    const args = [this.#table.sum(left), this.#table.sum(right)];
    return this.#table.linear(this.#table.intern({ symbol: productSymbol, args, sort: { kind: "int" }, role: plain }));
  }

  #node(term: Term): number {
    const node = this.#nodes.get(term) ?? this.#make(term);
    this.#nodes.set(term, node);
    return node;
  }

  #make(term: Term): number {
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
    const { index } = this.#table.datas.field(term, term.field);
    return this.#table.select(term, index, this.#node(term.arg));
  }

  // A value of a struct, or of an enum with one variant, is what rebuilding it from its fields gives.
  #datum(node: number): number {
    const { sort } = this.#table.node(node);
    if (sort.kind !== "data" || this.#defined.has(node)) { return node; }
    this.#defined.add(node);
    const { variants } = this.#table.datas.get(sort.name);
    if (variants.length === 1 && this.#table.datas.isInhabited(sort.name)) { this.#definitions.push(equal(node, this.#table.expand({ data: sort.name, variant: variants[0].name }, node))); }
    return node;
  }

  // A compound bool used as a value: a node that is true exactly when the formula holds.
  #proxy(term: Term): number {
    const node = this.#table.intern({ symbol: `formula ${this.#shared.rank(term)}`, args: [], sort: boolSort, role: plain });
    if (!this.#defined.has(node)) {
      this.#defined.add(node);
      const as = (holds: boolean): Formula => all([equal(node, holds ? trueNode : falseNode), this.#expand(term, holds)]);
      this.#definitions.push(any([as(true), as(false)]));
    }
    return node;
  }
}

export { Lowering };

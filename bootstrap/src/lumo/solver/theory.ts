import type { Formula, Literal } from "#src/lumo/solver/formula.ts";
import type { Node, Table } from "#src/lumo/solver/table.ts";
import { constant, subtract } from "#src/lumo/solver/linear.ts";
import { equal, nonnegative } from "#src/lumo/solver/formula.ts";
import { falseNode, trueNode } from "#src/lumo/solver/table.ts";
import { one, zero } from "#src/lumo/solver/integer.ts";
import type { Budget } from "#src/lumo/solver/steps.ts";
import { Closure } from "#src/lumo/solver/closure.ts";
import type { Linear } from "#src/lumo/solver/linear.ts";
import type { Model } from "#src/lumo/solver/model.ts";
import { Omega } from "#src/lumo/solver/omega.ts";

// Alternatives, one of which holds in every model: none means there is no model.
type Split = readonly Formula[];

interface Pair { readonly left: number; readonly right: number }

// The literals' congruences and integer values, which together are a candidate model once nothing is left to split.
class Theory {
  readonly #table: Readonly<Table>;
  readonly #literals: readonly Literal[];
  readonly #budget: Readonly<Budget>;
  readonly #nodes: readonly Node[];
  readonly #closure: Closure;
  #model: Model | undefined = undefined;

  public constructor(table: Readonly<Table>, literals: readonly Literal[], budget: Readonly<Budget>) {
    this.#table = table;
    this.#literals = literals;
    this.#budget = budget;
    this.#nodes = [...table.nodes];
    this.#closure = new Closure(this.#nodes.length);
  }

  // False when the literals contradict each other.
  public isConsistent(): boolean {
    for (const literal of this.#literals) {
      if (literal.kind === "equal") { this.#closure.merge(literal.left, literal.right); }
    }
    if (!this.#closure.close(this.#nodes, this.#budget) || this.#literals.some((literal) => this.#refuted(literal))) { return false; }
    this.#model = new Omega(this.#budget).solve({ equalities: this.#equalities(), inequalities: this.#literals.flatMap((literal) => literal.kind === "nonnegative" ? [literal.linear] : []) });
    return this.#model !== undefined;
  }

  #refuted(literal: Literal): boolean {
    if (literal.kind === "differ") { return this.#same(literal.left, literal.right); }
    if (literal.kind !== "excludes") { return false; }
    const role = this.#closure.constructorOf(literal.node)?.role;
    return role?.kind === "construct" && role.variant === literal.variant;
  }

  // A sum's node has the sum's value, and the int nodes of one class have one value.
  #equalities(): Linear[] {
    const equalities: Linear[] = [];
    for (const { id, sort, definition } of this.#nodes) {
      if (sort.kind === "int") {
        const root = this.#closure.root(id);
        if (definition !== undefined) { equalities.push(subtract(this.#variable(id), definition)); }
        if (root !== id) { equalities.push(subtract(this.#variable(id), this.#variable(root))); }
      }
    }
    return equalities;
  }

  // The unknown standing for a node's own value, defined or not.
  // eslint-disable-next-line class-methods-use-this
  #variable(id: number): Linear {
    return { coefficients: new Map([[id, one]]), constant: zero };
  }

  #value(id: number): bigint {
    return this.#model?.evaluate(this.#variable(id)) ?? zero;
  }

  #same(left: number, right: number): boolean {
    return this.#closure.root(left) === this.#closure.root(right);
  }

  // Equal in the candidate model.
  #equalInModel(left: number, right: number): boolean {
    return this.#same(left, right) || (this.#table.node(left).sort.kind === "int" && this.#value(left) === this.#value(right));
  }

  public holds(formula: Formula): boolean {
    switch (formula.kind) {
      case "all": { return formula.of.every((each) => this.holds(each)); }
      case "any": { return formula.of.some((each) => this.holds(each)); }
      case "equal": { return this.#equalInModel(formula.left, formula.right); }
      case "differ": { return !this.#equalInModel(formula.left, formula.right); }
      case "nonnegative": { return (this.#model?.evaluate(formula.linear) ?? zero) >= zero; }
      case "excludes": { return this.#closure.constructorOf(formula.node) !== undefined && !this.#refuted(formula); }
      default: { const exhaustive: never = formula; return exhaustive; }
    }
  }

  // A literal the candidate model does not yet honour: a difference it gives equal values, or a variant it must not be.
  public violated(): Split | undefined {
    for (const literal of this.#literals) {
      if (literal.kind === "differ" && !this.holds(literal)) { return this.#apart(literal); }
      if (literal.kind === "excludes" && this.#closure.constructorOf(literal.node) === undefined) { return this.#variants(literal.node); }
    }
    return undefined;
  }

  // What keeps the candidate from being a model although every literal and formula holds in it.
  public refine(): Split | undefined {
    const argument = this.#undecidedArgument();
    if (argument !== undefined) { return [equal(argument, trueNode), equal(argument, falseNode)]; }
    const unbuilt = this.#nodes.find(({ id, sort }) => sort.kind === "data" && this.#isSplittable(sort.name) && this.#closure.constructorOf(id) === undefined);
    if (unbuilt !== undefined) { return this.#variants(unbuilt.id); }
    const pair = this.#clash();
    return pair === undefined ? undefined : [equal(pair.left, pair.right), ...this.#apart(pair)];
  }

  // A finite type is split whether or not anything tests it, since it may be too small for what is asked of its values.
  // A type without variants is not: the table holds fields of variants no value takes, and they must contradict nothing.
  #isSplittable(data: string): boolean {
    return this.#table.datas.isFinite(data) && this.#table.datas.get(data).variants.length > 0;
  }

  #apart({ left, right }: Pair): Split {
    const below = (low: number, high: number): Formula => {
      const difference = subtract(this.#variable(high), this.#variable(low));
      return nonnegative(subtract(difference, constant(one)));
    };
    return [below(left, right), below(right, left)];
  }

  #variants(node: number): Split {
    const { sort } = this.#table.node(node);
    if (sort.kind !== "data") { throw new Error("only data has variants"); }
    const excluded = new Set(this.#literals.flatMap((literal) => literal.kind === "excludes" && this.#same(literal.node, node) ? [literal.variant] : []));
    return this.#table.datas.get(sort.name).variants
      .filter(({ name }) => !excluded.has(name))
      .map(({ name }) => equal(node, this.#table.expand({ data: sort.name, variant: name }, node)));
  }

  // A bool passed to a function or constructor, whose truth decides what that is equal to.
  #undecidedArgument(): number | undefined {
    return this.#nodes.flatMap(({ args }) => args).find((arg) =>
      this.#table.node(arg).sort.kind === "bool" && !this.#same(arg, trueNode) && !this.#same(arg, falseNode));
  }

  // Two applications the candidate gives equal arguments but not one class: an int argument pair to decide.
  #clash(): Pair | undefined {
    const applications = new Map<string, Node[]>();
    for (const node of this.#nodes.filter(({ args }) => args.length > 0)) {
      const others = applications.get(node.symbol) ?? [];
      applications.set(node.symbol, others);
      for (const other of others) {
        const pair = this.#undecided(node, other);
        if (pair !== undefined) { return pair; }
      }
      others.push(node);
    }
    return undefined;
  }

  #undecided(node: Node, other: Node): Pair | undefined {
    this.#budget.spend(1);
    if (this.#same(node.id, other.id) || !node.args.every((arg, index) => this.#equalInModel(arg, other.args[index]))) { return undefined; }
    const index = node.args.findIndex((arg, position) => !this.#same(arg, other.args[position]));
    return { left: node.args[index], right: other.args[index] };
  }
}

export { Theory };
export type { Split };

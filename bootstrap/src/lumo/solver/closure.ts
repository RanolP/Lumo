import { falseNode, productSymbol, trueNode } from "#src/lumo/solver/table.ts";
import type { Budget } from "#src/lumo/solver/budget.ts";
import type { Node } from "#src/lumo/solver/table.ts";

// Congruence closure over the table's nodes, with the rules of data: constructors are injective, different variants
// Differ, and a field of a constructor is its argument.
class Closure {
  readonly #parents: number[];
  // The constructor node of each class that has one, by representative.
  readonly #constructors = new Map<number, Node>();
  #clashed = false;
  #merges = 0;

  public constructor(size: number) {
    this.#parents = Array.from({ length: size }, (_unused, id) => id);
  }

  public root(id: number): number {
    let root = id;
    while (this.#parents[root] !== root) {
      this.#parents[root] = this.#parents[this.#parents[root]];
      root = this.#parents[root];
    }
    return root;
  }

  public constructorOf(id: number): Node | undefined {
    return this.#constructors.get(this.root(id));
  }

  public merge(left: number, right: number): void {
    const [first, second] = [this.root(left), this.root(right)];
    if (first !== second) {
      this.#parents[Math.max(first, second)] = Math.min(first, second);
      this.#merges += 1;
    }
  }

  // Merges until nothing follows. False when the merges contradict each other.
  public close(nodes: readonly Node[], budget: Readonly<Budget>): boolean {
    for (let before = -1; before !== this.#merges && !this.#clashed;) {
      budget.spend(nodes.length);
      before = this.#merges;
      this.#congruence(nodes);
      this.#injectivity(nodes);
      this.#selection(nodes);
    }
    return !this.#clashed && this.root(trueNode) !== this.root(falseNode);
  }

  #congruence(nodes: readonly Node[]): void {
    const seen = new Map<string, number>();
    for (const { id, symbol, args } of nodes) {
      if (args.length > 0) {
        const roots = args.map((arg) => this.root(arg));
        const signature = `${symbol} ${(symbol === productSymbol ? roots.toSorted((left, right) => left - right) : roots).join(" ")}`;
        const other = seen.get(signature);
        if (other === undefined) { seen.set(signature, id); } else { this.merge(id, other); }
      }
    }
  }

  #injectivity(nodes: readonly Node[]): void {
    this.#constructors.clear();
    for (const node of nodes) {
      if (node.role.kind === "construct") {
        const other = this.constructorOf(node.id);
        if (other === undefined) { this.#constructors.set(this.root(node.id), node); } else { this.#unify(other, node); }
      }
    }
  }

  #unify(left: Node, right: Node): void {
    if (left.symbol !== right.symbol) {
      this.#clashed = true;
      return;
    }
    for (const [index, arg] of left.args.entries()) { this.merge(arg, right.args[index]); }
  }

  #selection(nodes: readonly Node[]): void {
    for (const { id, args, role } of nodes) {
      if (role.kind === "select") {
        const built = this.constructorOf(args[0]);
        if (built?.role.kind === "construct" && built.role.variant === role.variant) { this.merge(id, built.args[role.index]); }
      }
    }
  }
}

export { Closure };

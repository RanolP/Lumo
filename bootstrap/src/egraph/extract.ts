import type { AppliedId, Language, RecExpr } from "#src/egraph/language.ts";
import { applySlots, childrenOf } from "#src/egraph/language.ts";

// A finite, nonnegative cost, monotone in each child cost.
// Require at least the cost of every child so the cheapest ready class settles first.
type CostFunction<Node> = (node: Readonly<Node>, childCosts: readonly number[]) => number;

const astSize: CostFunction<unknown> = (_node, childCosts) => childCosts.reduce((total, cost) => total + cost, 1);

interface Candidate<Node> {
  readonly id: number;
  readonly node: Readonly<Node>;
  readonly children: readonly AppliedId[];
  remaining: number;
}

interface Choice<Node> {
  readonly candidate: Readonly<Candidate<Node>>;
  readonly cost: number;
}

const heapArity = 2;

class Extraction<Node> {
  readonly #ready: Choice<Node>[] = [];
  readonly #best = new Map<number, Choice<Node>>();
  readonly #parents = new Map<number, Candidate<Node>[]>();
  readonly #language: Language<Node>;
  readonly #cost: CostFunction<Node>;

  public constructor(language: Language<Node>, cost: CostFunction<Node>) {
    this.#language = language;
    this.#cost = cost;
  }

  #push(choice: Choice<Node>): void {
    const heap = this.#ready;
    let position = heap.length;
    while (position > 0) {
      const parent = Math.floor((position - 1) / heapArity);
      if (heap[parent].cost <= choice.cost) { break; }
      heap[position] = heap[parent];
      position = parent;
    }
    heap[position] = choice;
  }

  #sink(last: Choice<Node>): void {
    const heap = this.#ready;
    let position = 0;
    for (let left = 1; left < heap.length; left = position * heapArity + 1) {
      const right = left + 1;
      const child = right < heap.length && heap[right].cost < heap[left].cost ? right : left;
      if (last.cost <= heap[child].cost) { break; }
      heap[position] = heap[child];
      position = child;
    }
    heap[position] = last;
  }

  #pop(): Choice<Node> | undefined {
    const [top] = this.#ready;
    const last = this.#ready.pop();
    if (last !== undefined && this.#ready.length > 0) { this.#sink(last); }
    return top;
  }

  public add(id: number, node: Readonly<Node>): void {
    const children = childrenOf(this.#language, node);
    const dependencies = new Set(children.map((child) => child.id));
    const candidate = { id, node, children, remaining: dependencies.size };
    if (dependencies.size === 0) {
      this.#queue(candidate);
      return;
    }
    for (const dependency of dependencies) {
      const parents = this.#parents.get(dependency) ?? [];
      parents.push(candidate);
      this.#parents.set(dependency, parents);
    }
  }

  #choice(id: number): Choice<Node> {
    const choice = this.#best.get(id);
    if (choice === undefined) { throw new Error(`E-class ${id} has no finite extraction`); }
    return choice;
  }

  #queue(candidate: Readonly<Candidate<Node>>): void {
    const costs = candidate.children.map(({ id }) => this.#choice(id).cost);
    const cost = this.#cost(candidate.node, costs);
    if (!Number.isFinite(cost) || cost < 0 || costs.some((child) => cost < child)) {
      throw new Error(`Invalid extraction cost ${cost} for e-class ${candidate.id} with child costs [${costs.join(", ")}]`);
    }
    this.#push({ candidate, cost });
  }

  #settle(choice: Choice<Node>): void {
    const { id } = choice.candidate;
    if (this.#best.has(id)) { return; }
    this.#best.set(id, choice);
    for (const parent of this.#parents.get(id) ?? []) {
      parent.remaining -= 1;
      if (parent.remaining === 0 && !this.#best.has(parent.id)) { this.#queue(parent); }
    }
  }

  public extract(root: AppliedId): RecExpr<Node> {
    while (!this.#best.has(root.id)) {
      const next = this.#pop();
      if (next === undefined) { break; }
      this.#settle(next);
    }
    return this.#build(root);
  }

  #build(root: AppliedId): RecExpr<Node> {
    const { candidate } = this.#choice(root.id);
    const node = applySlots(this.#language, candidate.node, root.slots);
    const children = childrenOf(this.#language, node).map((child) => this.#build(child));
    return { node, children };
  }
}

export type { CostFunction };
export { astSize, Extraction };

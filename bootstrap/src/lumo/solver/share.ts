import type { Problem, Term } from "#src/lumo/solver/syntax.ts";

// One distinct term: the fields that are not terms, written in one order, and its subterms.
interface Info { readonly head: string; readonly children: readonly Term[]; readonly height: number; uses: number }

const childrenOf = (term: Term): readonly Term[] => {
  if (term.kind === "int" || term.kind === "bool") { return []; }
  if (term.kind === "not" || term.kind === "field" || term.kind === "is") { return [term.arg]; }
  return "args" in term ? term.args : [term.left, term.right];
};

const headOf = (term: Term): string => {
  if (term.kind === "int" || term.kind === "bool") { return JSON.stringify([term.kind, String(term.value)]); }
  if (term.kind === "apply") { return JSON.stringify([term.kind, term.symbol, term.sort.kind, "name" in term.sort ? term.sort.name : ""]); }
  if (term.kind === "construct" || term.kind === "is") { return JSON.stringify([term.kind, term.data, term.variant]); }
  return JSON.stringify(term.kind === "field" ? [term.kind, term.data, term.variant, term.field] : [term.kind]);
};

const rebuilt = (term: Term, children: readonly Term[]): Term => {
  const [first, second] = children;
  if (term.kind === "int" || term.kind === "bool") { return term; }
  if (term.kind === "not" || term.kind === "field" || term.kind === "is") { return { ...term, arg: first }; }
  return "args" in term ? { ...term, args: children } : { ...term, left: first, right: second };
};

// A number every shared term has. One without it would pass for another term, so asking is an error.
const numberOf = (numbers: Readonly<ReadonlyMap<Term, number>>, term: Term): number => {
  const number = numbers.get(term);
  if (number === undefined) { throw new Error("a term that was not shared"); }
  return number;
};

interface Keyed { readonly term: Term; readonly head: string; readonly below: readonly number[] }

const compare = (left: Keyed, right: Keyed): number => {
  if (left.head !== right.head) { return left.head < right.head ? -1 : 1; }
  const differs = left.below.findIndex((rank, index) => rank !== right.below[index]);
  if (differs === -1) { return left.below.length - right.below.length; }
  return left.below[differs] - right.below[differs];
};

// Makes equal terms one object, however the caller built them, so that walking each object once walks each term once.
class Sharing {
  readonly #byObject = new Map<Term, Term>();
  readonly #byKey = new Map<string, Term>();
  readonly #numbers = new Map<Term, number>();
  readonly #infos = new Map<Term, Info>();

  public share(term: Term): Term {
    const known = this.#byObject.get(term);
    if (known !== undefined) { return known; }
    const children = childrenOf(term).map((child) => this.share(child));
    const key = `${headOf(term)} ${children.map((child) => numberOf(this.#numbers, child)).join(" ")}`;
    const shared = this.#byKey.get(key) ?? this.#add(key, term, children);
    this.#byObject.set(term, shared);
    return shared;
  }

  #add(key: string, term: Term, children: readonly Term[]): Term {
    const shared = rebuilt(term, children);
    let height = 0;
    for (const child of children) {
      const info = this.#info(child);
      info.uses += 1;
      height = Math.max(height, info.height + 1);
    }
    this.#numbers.set(shared, this.#byKey.size);
    this.#byKey.set(key, shared);
    this.#infos.set(shared, { head: headOf(term), children, height, uses: 0 });
    return shared;
  }

  #info(term: Term): Info {
    const info = this.#infos.get(term);
    if (info === undefined) { throw new Error("a term that was not shared"); }
    return info;
  }

  // How many places in the terms shared so far hold this one.
  public uses(term: Term): number { return this.#info(term).uses; }

  // Numbers every term by its structure alone, a term above all of its subterms: the order the solver takes terms in.
  public ranks(): ReadonlyMap<Term, number> {
    const levels: Term[][] = [];
    for (const [term, { height }] of this.#infos) { (levels[height] ??= []).push(term); }
    const ranks = new Map<Term, number>();
    for (const level of levels) {
      const keyed = level.map((term): Keyed => ({ term, head: this.#info(term).head, below: this.#info(term).children.map((child) => numberOf(ranks, child)) }));
      for (const { term } of keyed.toSorted((left, right) => compare(left, right))) { ranks.set(term, ranks.size); }
    }
    return ranks;
  }
}

interface Shared {
  // The facts, each once, in the solver's order.
  readonly facts: readonly Term[];
  readonly goal: Term;
  readonly uses: (term: Term) => number;
  readonly rank: (term: Term) => number;
}

const share = ({ facts, goal }: Problem): Shared => {
  const sharing = new Sharing();
  const shared = { goal: sharing.share(goal), facts: [...new Set(facts.map((fact) => sharing.share(fact)))] };
  const ranks = sharing.ranks();
  const rank = (term: Term): number => numberOf(ranks, term);
  return { goal: shared.goal, facts: shared.facts.toSorted((left, right) => rank(left) - rank(right)), uses: (term) => sharing.uses(term), rank };
};

export { childrenOf, share };
export type { Shared };

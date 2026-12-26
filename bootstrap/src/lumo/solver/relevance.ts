import type { Term } from "#src/lumo/solver/syntax.ts";
import { childrenOf } from "#src/lumo/solver/share.ts";

// Which of the shared terms hold which symbols. Every term is walked a fixed number of times.
class Occurrences {
  readonly #parents = new Map<Term, Term[]>();
  readonly #applications = new Map<string, Term[]>();
  // The terms with a symbol somewhere in them.
  readonly #symbolic = new Set<Term>();
  readonly #walked = new Set<Term>();
  readonly #symbols = new Set<string>();
  readonly #above = new Set<Term>();
  readonly #below = new Set<Term>();

  public hasSymbol(term: Term): boolean {
    if (!this.#walked.has(term)) {
      this.#walked.add(term);
      if (term.kind === "apply") { this.#note(term.symbol, term); }
      for (const child of childrenOf(term)) { this.#hold(term, child); }
    }
    return this.#symbolic.has(term);
  }

  #hold(parent: Term, child: Term): void {
    const parents = this.#parents.get(child) ?? [];
    parents.push(parent);
    this.#parents.set(child, parents);
    if (this.hasSymbol(child)) { this.#symbolic.add(parent); }
  }

  #note(symbol: string, term: Term): void {
    const applications = this.#applications.get(symbol) ?? [];
    applications.push(term);
    this.#applications.set(symbol, applications);
    this.#symbolic.add(term);
  }

  // The symbols in the term that none asked about before had.
  public symbolsOf(term: Term): readonly string[] {
    if (this.#below.has(term)) { return []; }
    this.#below.add(term);
    const own = term.kind === "apply" && !this.#symbols.has(term.symbol) ? [term.symbol] : [];
    for (const symbol of own) { this.#symbols.add(symbol); }
    return [...own, ...childrenOf(term).flatMap((child) => this.symbolsOf(child))];
  }

  // The terms holding any of the symbols that were not returned before.
  public holding(symbols: readonly string[]): readonly Term[] {
    const pending = symbols.flatMap((symbol) => this.#applications.get(symbol) ?? []);
    const found: Term[] = [];
    for (let term = pending.pop(); term !== undefined; term = pending.pop()) {
      if (!this.#above.has(term)) {
        this.#above.add(term);
        found.push(term);
        for (const parent of this.#parents.get(term) ?? []) { pending.push(parent); }
      }
    }
    return found;
  }
}

// The terms that hold a symbol of these that none asked about before had.
const beside = (occurrences: Readonly<Occurrences>, terms: readonly Term[]): readonly Term[] =>
  occurrences.holding(terms.flatMap((term) => occurrences.symbolsOf(term)));

// Takes the facts level by level, starting from the terms of the first.
const inLevels = (occurrences: Readonly<Occurrences>, facts: readonly Term[], first: readonly Term[]): readonly Term[] => {
  const positions = new Map(facts.map((fact, position) => [fact, position]));
  const earlier = (left: Term, right: Term): number => (positions.get(left) ?? 0) - (positions.get(right) ?? 0);
  const ordered = new Set<Term>();
  for (let level = first; ordered.size < facts.length;) {
    const near = level.filter((term) => positions.has(term) && !ordered.has(term)).toSorted(earlier);
    // What shares nothing with the facts reached so far is equally far.
    const next = near.length > 0 ? near : facts.filter((fact) => !ordered.has(fact));
    for (const fact of next) { ordered.add(fact); }
    level = beside(occurrences, next);
  }
  return [...ordered];
};

// The facts nearest the goal first: those sharing a symbol with it, then those sharing one with these, and so on. The
// Search splits disjunctions in this order, so that ones that say nothing about the goal wait, and mostly are never
// Split. Within one distance the order they come in is kept. The facts are distinct and shared.
const byRelevance = (goal: Term, facts: readonly Term[]): readonly Term[] => {
  const occurrences = new Occurrences();
  const symbolless = [goal, ...facts].filter((term) => !occurrences.hasSymbol(term));
  return inLevels(occurrences, facts, [...symbolless, ...beside(occurrences, [goal])]);
};

export { byRelevance };

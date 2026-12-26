import type { Term } from "#src/lumo/solver/syntax.ts";
import { canonical } from "#src/lumo/solver/canonical.ts";

const symbolsOf = (term: Term): readonly string[] => {
  const children = Object.values(term).flat().filter((child): child is Term => typeof child === "object");
  const own = term.kind === "apply" ? [term.symbol] : [];
  return [...own, ...children.flatMap((child) => symbolsOf(child))];
};

interface Fact { readonly term: Term; readonly symbols: readonly string[] }

// The facts one step farther from the goal than the symbols reached. What shares nothing with them is equally far.
const nearest = (waiting: readonly Fact[], reached: Readonly<ReadonlySet<string>>): readonly Fact[] => {
  const near = waiting.filter(({ symbols }) => symbols.length === 0 || symbols.some((symbol) => reached.has(symbol)));
  return near.length > 0 ? near : waiting;
};

const inTextOrder = (facts: readonly Term[]): readonly Fact[] => facts.map((term): readonly [string, Term] => [canonical(term), term])
  .toSorted(([left], [right]) => left < right ? -1 : Number(left > right))
  .map(([, term]) => ({ term, symbols: symbolsOf(term) }));

// The facts nearest the goal first: those sharing a symbol with it, then those sharing one with these, and so on. The
// Search splits disjunctions in this order, so that ones that say nothing about the goal wait, and mostly are never
// Split. Within one distance the order is that of the facts' text, so the caller's order makes no difference.
const byRelevance = (goal: Term, facts: readonly Term[]): readonly Term[] => {
  let waiting = inTextOrder(facts);
  const reached = new Set(symbolsOf(goal));
  const ordered: Term[] = [];
  while (waiting.length > 0) {
    const next = new Set(nearest(waiting, reached));
    ordered.push(...Array.from(next, ({ term }) => term));
    for (const symbol of [...next].flatMap(({ symbols }) => symbols)) { reached.add(symbol); }
    waiting = waiting.filter((fact) => !next.has(fact));
  }
  return ordered;
};

export { byRelevance };

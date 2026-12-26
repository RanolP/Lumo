import type { Term } from "#src/lumo/solver/syntax.ts";

// The same text for the same term, on which the solver orders facts.
const canonical = (term: Term): string => JSON.stringify(term, (_key, value: unknown) => typeof value === "bigint" ? `${value}n` : value);

export { canonical };

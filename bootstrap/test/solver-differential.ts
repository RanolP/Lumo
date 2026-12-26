import type { Domain } from "./solver-brute.ts";
import type { Problem } from "#src/lumo/solver/syntax.ts";
import { Random } from "./solver-random.ts";
import { hasCountermodel } from "./solver-brute.ts";
import { solve } from "#src/lumo/solver/solve.ts";

interface Source { readonly domain: Domain; readonly draw: (random: Readonly<Random>) => Problem }

type Outcome =
  | "proved"
  // Proved only because no interpretation makes the facts true.
  | "vacuous"
  // Brute force has a countermodel and the solver did not prove.
  | "refuted"
  // True over the domain, yet not proved, by the solver's reason.
  | "missed: counterexample" | "missed: step limit"
  // Proved although brute force has a countermodel: the one thing that must not happen.
  | "unsound";

const outcome = ({ domain }: Source, problem: Problem): Outcome => {
  const answer = solve(problem);
  if (hasCountermodel(domain, problem)) { return answer.proved ? "unsound" : "refuted"; }
  if (!answer.proved) { return `missed: ${answer.reason}`; }
  return hasCountermodel(domain, { ...problem, goal: { kind: "bool", value: false } }) ? "proved" : "vacuous";
};

// How many of the problems drawn had each outcome, and the unsound ones.
const differential = (source: Source, seed: number, count: number): { readonly counts: Readonly<Record<Outcome, number>>; readonly unsound: readonly Problem[] } => {
  const counts = { "proved": 0, "vacuous": 0, "refuted": 0, "missed: counterexample": 0, "missed: step limit": 0, "unsound": 0 };
  const random = new Random(seed);
  const unsound: Problem[] = [];
  for (let index = 0; index < count; index += 1) {
    const problem = source.draw(random);
    const result = outcome(source, problem);
    counts[result] += 1;
    if (result === "unsound") { unsound.push(problem); }
  }
  return { counts, unsound };
};

export { differential };

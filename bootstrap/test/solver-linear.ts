// Random systems of linear inequalities with larger coefficients, where integer and rational answers differ.
import type { Problem, Term } from "#src/lumo/solver/syntax.ts";
import type { Domain } from "./solver-brute.ts";
import type { Random } from "./solver-random.ts";
import type { Vocabulary } from "./solver-terms.ts";
import { read } from "./solver-terms.ts";

const vocabulary: Vocabulary = { symbols: { "x": "Int", "y": "Int", "z": "Int" } };
const names = Object.keys(vocabulary.symbols);
const reach = 4;
const domain: Domain = { datas: [], ints: Array.from({ length: reach + reach + 1 }, (_unused, index) => BigInt(index - reach)), opaques: [] };

const most = { coefficient: 7, offset: 12, facts: 4 };
const signed = (random: Readonly<Random>, bound: number): number => random.below(bound + bound + 1) - bound;

// The sum with these coefficients, its terms in a random order, since the order must not matter.
const sum = (random: Readonly<Random>, coefficients: readonly number[]): string => {
  const first = random.below(names.length);
  const turned = [...names.keys()].map((index) => (index + first) % names.length);
  let written = "0";
  for (const index of random.pick([turned, turned.toReversed()])) { written = `(+ ${written} (* ${coefficients[index]} ${names[index]}))`; }
  return written;
};

const comparison = (random: Readonly<Random>): string => {
  const coefficients = names.map(() => signed(random, most.coefficient));
  const offset = signed(random, most.offset);
  const single = `(${random.pick(["<=", "<=", "<=", "=", "!="])} ${sum(random, coefficients)} ${offset})`;
  // An equality said as two inequalities.
  const pinned = `(and (<= ${sum(random, coefficients)} ${offset}) (<= ${-offset} ${sum(random, coefficients.map((coefficient) => -coefficient))}))`;
  return random.pick([single, single, single, pinned]);
};

const parse = (source: string): Term => read(vocabulary, source);

const linear = (random: Readonly<Random>): Problem => {
  const bounds = names.flatMap((name) => [`(<= -${reach} ${name})`, `(<= ${name} ${reach})`]);
  const facts = Array.from({ length: 1 + random.below(most.facts) }, () => comparison(random));
  const goal = random.pick(["false", comparison(random)]);
  return { datas: [], facts: [...bounds, ...facts].map((source) => parse(source)), goal: parse(goal) };
};

export { domain, linear };

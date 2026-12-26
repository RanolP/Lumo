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

const comparison = (random: Readonly<Random>): string => {
  let sum = "0";
  for (const name of names) { sum = `(+ ${sum} (* ${signed(random, most.coefficient)} ${name}))`; }
  return `(${random.pick(["<=", "<=", "<=", "=", "!="])} ${sum} ${signed(random, most.offset)})`;
};

const parse = (source: string): Term => read(vocabulary, source);

const linear = (random: Readonly<Random>): Problem => {
  const bounds = names.flatMap((name) => [`(<= -${reach} ${name})`, `(<= ${name} ${reach})`]);
  const facts = Array.from({ length: 1 + random.below(most.facts) }, () => comparison(random));
  const goal = random.pick(["false", comparison(random)]);
  return { datas: [], facts: [...bounds, ...facts].map((source) => parse(source)), goal: parse(goal) };
};

export { domain, linear };

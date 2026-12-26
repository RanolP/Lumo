// Random formulas over functions, bools, data and opaque values, with the facts that keep every uninterpreted value in
// A small domain.
import type { Grammar, Random } from "./solver-random.ts";
import type { Problem, Term } from "#src/lumo/solver/syntax.ts";
import { declarations, read } from "./solver-terms.ts";
import type { Domain } from "./solver-brute.ts";
import type { Vocabulary } from "./solver-terms.ts";
import { fill } from "./solver-random.ts";

const vocabulary: Vocabulary = {
  datas: {
    Color: { red: {}, green: {}, blue: {} },
    Option: { none: {}, some: { value: "Int" } },
    Pair: { pair: { first: "Int", second: "Bool" } },
  },
  symbols: {
    "x": "Int", "y": "Int", "z": "Int", "f": "Int", "g": "Int", len: "Int", "u": "Int", "h": "Int", "p": "Bool", "q": "Bool", "P": "Bool",
    "c": "Color", "d": "Color", next: "Color", "m": "Option", "n": "Option", "k": "Option", "w": "Pair", "s": "Pair",
    "a": "Element", "b": "Element", "F": "Element", "e": "Element", "o": "Element",
  },
};

const grammar: Grammar = {
  int: {
    leaves: ["x", "y", "z", "-1", "0", "1", "2"],
    forms: [
      "(f $int)", "(g $int $int)", "(+ $int $int)", "(- $int $int)", "(* $factor $int)", "(* $int $int)", "(len#A $element)",
      "(len#B $element)", "(u $color)", "(h $bool)", "(Option.some.value $option)", "(Pair.pair.first $pair)",
    ],
  },
  factor: { leaves: ["2", "3", "-2"], forms: [] },
  bool: { leaves: ["p", "q", "true", "false"], forms: ["(P $int)", "(< $int $int)", "(not $bool)", "(or $bool $bool)", "(Pair.pair.second $pair)"] },
  color: { leaves: ["c", "d", "(Color.red)", "(Color.green)", "(Color.blue)"], forms: ["(next $color)"] },
  option: { leaves: ["m", "n", "(Option.none)"], forms: ["(Option.some $int)", "(k $int)"] },
  pair: { leaves: ["w", "s"], forms: ["(Pair.pair $int $bool)"] },
  element: { leaves: ["a", "b"], forms: ["(F $element)"] },
  relation: { leaves: ["=", "=", "!=", "<", "<=", "<="], forms: [] },
  atom: {
    leaves: [],
    forms: [
      "($relation $int $int)", "($relation $int $int)", "($relation $int $int)", "($relation $int $int)", "$bool", "(= $bool $bool)",
      "(= $color $color)", "(= $option $option)", "(= $pair $pair)", "(= $element $element)", "(Color.red? $color)",
      "(Color.green? $color)", "(Option.some? $option)",
    ],
  },
};

const least = -1n;
const greatest = 1n;
const between = 0n;
const domain: Domain = { datas: declarations(vocabulary), ints: [least, between, greatest], opaques: [0, 1] };

const depths = 2;
const most = { atoms: 4, facts: 4 };
const fewestAtoms = 2;

// A formula over a few shared atoms, so that facts and goal speak of the same things.
const formula = (random: Readonly<Random>, atoms: readonly string[], depth: number): string => {
  if (depth === 0 || random.below(depths) === 0) {
    const chosen = random.pick(atoms);
    return random.pick([chosen, chosen, `(not ${chosen})`]);
  }
  const operator = random.pick(["and", "or", "or", "=>"]);
  return `(${operator} ${formula(random, atoms, depth - 1)} ${formula(random, atoms, depth - 1)})`;
};

// Every subterm of a term, itself among them.
const subterms = (term: Term): readonly Term[] => {
  const children = Object.values(term).flat().filter((child): child is Term => typeof child === "object");
  return [term, ...children.flatMap((child) => subterms(child))];
};

const within = (term: Term): Term => ({
  kind: "and",
  args: [{ kind: "atMost", left: { kind: "int", value: least }, right: term }, { kind: "atMost", left: term, right: { kind: "int", value: greatest } }],
});

const opaqueNames = ["e", "o"];

// The two values every opaque term takes.
const either = (term: Term): Term => ({ kind: "or", args: opaqueNames.map((name) => ({ kind: "equal", left: term, right: read(vocabulary, name) })) });

// The int field of each data that has one, which is what of such a value can be out of the domain.
const intFields: ReadonlyMap<string, { readonly variant: string; readonly field: string }> = new Map([
  ["Option", { variant: "some", field: "value" }],
  ["Pair", { variant: "pair", field: "first" }],
]);

const boundedData = (term: Term, name: string): readonly Term[] => {
  const member = intFields.get(name);
  return member === undefined ? [] : [within({ kind: "field", data: name, ...member, arg: term })];
};

// The facts that keep the value of an uninterpreted term in the domain the brute force tries.
const bounding = (term: Term): readonly Term[] => {
  if (term.kind === "field") { return term.field === "second" ? [] : [within(term)]; }
  if (term.kind !== "apply" || opaqueNames.includes(term.symbol)) { return []; }
  const { sort } = term;
  if (sort.kind === "data") { return boundedData(term, sort.name); }
  if (sort.kind === "bool") { return []; }
  return [sort.kind === "int" ? within(term) : either(term)];
};

const boundsOf = (terms: readonly Term[]): readonly Term[] => {
  const distinct = new Map<string, Term>();
  for (const term of terms.flatMap((each) => subterms(each))) {
    distinct.set(JSON.stringify(term, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value), term);
  }
  return [...distinct.values()].flatMap((term) => bounding(term));
};

const atom = (random: Readonly<Random>): string => fill(random, grammar, { form: "$atom", depth: 1 + random.below(depths) });

const mixed = (random: Readonly<Random>): Problem => {
  const atoms = Array.from({ length: fewestAtoms + random.below(most.atoms - 1) }, () => atom(random));
  const draw = (): Term => read(vocabulary, formula(random, atoms, depths));
  const facts = Array.from({ length: 1 + random.below(most.facts) }, draw);
  const goal = draw();
  return { datas: domain.datas, facts: [...boundsOf([goal, ...facts]), ...facts], goal };
};

export { domain, mixed };

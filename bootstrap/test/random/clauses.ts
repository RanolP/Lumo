/* oxlint-disable eslint/max-statements, eslint/no-magic-numbers, typescript/prefer-readonly-parameter-types -- the numbers are odds and how many clauses are tried */
// Candidate ensures: those the runs show true, those nearly true, and some at random.
import type { Random, Type, Value } from "./language.ts";

type Term =
  | { readonly kind: "return" }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "part"; readonly name: string; readonly index: number; readonly written: string }
  | { readonly kind: "literal"; readonly value: bigint | boolean };
interface Atom { readonly operator: "===" | "<="; readonly left: Term; readonly right: Term }
interface Clause { readonly premise: Atom | undefined; readonly either: readonly Atom[] }
// A run that returned: what the fn was given and what it gave.
interface Run { readonly given: Readonly<ReadonlyMap<string, Value>>; readonly result: Value }

const term = (found: Term): string => {
  if (found.kind === "return") { return "return"; }
  if (found.kind === "name") { return found.name; }
  if (found.kind === "part") { return `${found.name}.${found.written}`; }
  return typeof found.value === "boolean" ? `Bool.${found.value}` : String(found.value);
};
const atom = ({ operator, left, right }: Atom): string => `${term(left)} ${operator} ${term(right)}`;
const written = ({ premise, either }: Clause): string => `${premise === undefined ? "" : `${atom(premise)} -> `}${either.map((each) => atom(each)).join(" || ")}`;

const valueOf = (found: Term, { given, result }: Run): Value => {
  if (found.kind === "return") { return result; }
  if (found.kind === "literal") { return found.value; }
  const value = given.get(found.name);
  if (found.kind === "name") {
    if (value === undefined) { throw new TypeError(`internal error: ${found.name}`); }
    return value;
  }
  if (typeof value !== "object") { throw new TypeError("internal error: no fields"); }
  return value.fields[found.index];
};
const same = (first: Value, second: Value): boolean => {
  if (typeof first !== "object" || typeof second !== "object") { return first === second; }
  return first.tag === second.tag && first.fields.every((field, index) => same(field, second.fields[index]));
};
const met = ({ operator, left, right }: Atom, run: Run): boolean => {
  const first = valueOf(left, run);
  const second = valueOf(right, run);
  return operator === "===" ? same(first, second) : first <= second;
};
const holds = ({ premise, either }: Clause, run: Run): boolean => (premise !== undefined && !met(premise, run)) || either.some((each) => met(each, run));

const atoms = (type: Type): readonly Term[] => {
  if (type === "Bool") { return [{ kind: "name", name: "b" }, { kind: "literal", value: true }, { kind: "literal", value: false }]; }
  const literals: readonly Term[] = [0n, 1n, 2n].map((value) => ({ kind: "literal", value }));
  if (type === "u8") { return [...literals, { kind: "name", name: "k" }, { kind: "part", name: "r", index: 0, written: "from" }, { kind: "part", name: "r", index: 1, written: "to" }]; }
  if (type === "R") { return [{ kind: "name", name: "r" }]; }
  if (type === "i64") { return [...literals, { kind: "name", name: "z" }]; }
  return [...literals, { kind: "name", name: "x" }, { kind: "name", name: "y" }, { kind: "part", name: "p", index: 0, written: "0" }, { kind: "part", name: "p", index: 1, written: "1" }];
};

const premises = (random: Random): Atom => {
  const type = random.pick<Type>(["i32", "i32", "i32", "Bool", "u8"]);
  const left = random.pick(atoms(type).filter((each) => each.kind !== "literal"));
  const right = random.pick(atoms(type).filter((each) => each.kind === "literal"));
  return { operator: type !== "Bool" && random.chance(0.25) ? "<=" : "===", left, right };
};

const candidate = (random: Random, type: Type): Clause => {
  const one = (): Atom => {
    const other = random.pick(atoms(type));
    if (type === "Bool" || type === "R" || random.chance(0.75)) { return { operator: "===", left: { kind: "return" }, right: other }; }
    return random.chance(0.5) ? { operator: "<=", left: { kind: "return" }, right: other } : { operator: "<=", left: other, right: { kind: "return" } };
  };
  const either = [one()];
  while (either.length < 4 && random.chance(0.4)) { either.push(one()); }
  return { premise: random.chance(0.5) ? premises(random) : undefined, either };
};

const searched = 600;

// Every ensures that says which value returns when a part of the pair is a given one.
const whenPart = (type: Type): readonly Clause[] => ([0, 1] as const).flatMap((index) => atoms("i32").filter((each) => each.kind === "literal").flatMap((literal) => atoms(type).map((given): Clause => ({
  premise: { operator: "===", left: { kind: "part", name: "p", index, written: String(index) }, right: literal },
  either: [{ operator: "===", left: { kind: "return" }, right: given }],
}))));

// Of many candidates, some true in every run and some false in few: what a prover that reads a fn wrongly would take.
const chosen = (random: Random, type: Type, runs: readonly Run[]): readonly Clause[] => {
  const found = Array.from({ length: searched }, () => candidate(random, type));
  const scored = found.map((clause) => ({ clause, failed: runs.filter((run) => !holds(clause, run)).length, met: runs.some((run) => clause.premise === undefined || met(clause.premise, run)) }));
  const informative = scored.filter((each) => each.met);
  const firstOf = (wanted: (failed: number) => boolean, count: number): readonly Clause[] => [...new Map(informative.filter((each) => wanted(each.failed)).map((each) => [written(each.clause), each.clause])).values()].slice(0, count);
  const exact = whenPart(type).filter((clause) => runs.every((run) => holds(clause, run)) && runs.some((run) => clause.premise !== undefined && met(clause.premise, run)));
  return [...exact.slice(0, 8), ...firstOf((failed) => failed === 0, 4), ...firstOf((failed) => failed > 0 && failed * 6 < runs.length, 5), ...firstOf((failed) => failed * 6 >= runs.length, 10)];
};

export { chosen, holds, written };
export type { Clause, Run };

/* oxlint-disable eslint/max-statements, eslint/sort-imports, eslint/no-magic-numbers, eslint/no-nested-ternary, unicorn/no-nested-ternary, eslint/no-use-before-define, eslint/no-continue, eslint/init-declarations, unicorn/no-useless-undefined, oxc/no-map-spread, typescript/prefer-readonly-parameter-types -- the steps of one search, read top down */
// Proves one generated program fn by fn and runs each fn it accepts on many inputs.
import { fn, prelude } from "./print.ts";
import type { Fn, Type, Value } from "./language.ts";
import { parameters, Random } from "./language.ts";
import { chosen, holds, written } from "./clauses.ts";
import type { Clause, Run } from "./clauses.ts";
import { Broken, Halt } from "./values.ts";
import { Interpreter } from "./interpret.ts";
import type { Reads } from "./interpret.ts";
import { body, inputs, itself } from "./programs.ts";
import { prover } from "./prover.ts";
import { bounds, joinBody } from "./joins.ts";

interface Tally { programs: number; unlowered: number; fns: number; accepted: number; nontrivial: number; binding: number; performing: number; readonly failures: string[] }

const sampled = 200;

const returned = (fns: Readonly<ReadonlyMap<string, Fn>>, target: Fn, { given, reads }: { readonly given: readonly Value[]; readonly reads: Reads }): Run | "broken" | undefined => {
  try {
    const { result } = new Interpreter(fns, reads).run(target, given);
    return { given: new Map(parameters.map((parameter, index) => [parameter.name, given[index]])), result };
  } catch (error) {
    if (error instanceof Halt) { return undefined; }
    if (error instanceof Broken) { return "broken"; }
    throw error;
  }
};

const observed = (fns: Readonly<ReadonlyMap<string, Fn>>, target: Fn, given: readonly (readonly Value[])[]): { readonly runs: readonly Run[]; readonly broken: readonly Value[] | undefined } => {
  const runs: Run[] = [];
  let broken: readonly Value[] | undefined;
  for (const each of given) {
    for (const reads of target.mutating ? ["current", "entry"] as const : ["current"] as const) {
      const run = returned(fns, target, { given: each, reads });
      if (run === "broken") { broken ??= each; } else if (run !== undefined) { runs.push(run); }
    }
  }
  return { runs, broken };
};

const shown = (value: unknown): string => JSON.stringify(value, (_key, part: unknown) => typeof part === "bigint" ? Number(part) : part);

// One program: helpers whose facts the targets lean on, then each target's body once for each ensures tried on it.
const helpers = [{ name: "g1", result: "i32", mutating: false }, { name: "g2", result: "Bool", mutating: false }, { name: "g3", result: "R", mutating: false }, { name: "m1", result: "i32", mutating: true }] as const;
const targets = 5;

interface Written { readonly source: string; readonly name: string; readonly fn: Fn; readonly clause: Clause | undefined; readonly runs: readonly Run[]; readonly broken: readonly Value[] | undefined; readonly calls: readonly string[] }

const trivial = (clause: Clause, result: Type): boolean => {
  const others: readonly Value[] = result === "Bool" ? [true, false] : [-7n, 0n, 1n, 2n, 99n];
  const given = new Map<string, Value>(parameters.map(({ name, type }) => [name, type === "Pair" || type === "R" ? { tag: type, fields: [1n, 1n] } : type === "Bool" ? true : 1n]));
  return others.every((value) => holds(clause, { given, result: value }));
};

// Whether a node of a generated tree, or one inside it, passes the test.
const some = (value: unknown, test: (node: { readonly kind?: unknown }) => boolean): boolean => typeof value === "object" && value !== null && (test(value) || Object.values(value).some((inner) => some(inner, test)));

const writeOne = (random: Random, { name, result, mutating }: Pick<Fn, "name" | "result" | "mutating">, { fns, count }: { readonly fns: Map<string, Fn>; readonly count: number }): readonly Written[] => {
  const callees = helpers.filter((each) => fns.has(each.name)).map((each) => ({ ...each, recursive: false }));
  const target: Fn = { name, result, mutating, body: body(random, { name, result, mutating }, callees) };
  const known = new Map([...fns, [itself(name), target]]);
  const { runs, broken } = observed(known, target, inputs(random, mutating, sampled));
  const source = fn(target, undefined);
  const calls = callees.map((each) => each.name).filter((callee) => source.includes(`${callee}(`));
  const clauses = runs.length === 0 ? [] : chosen(random, result, runs).slice(0, count);
  return [...clauses, ...clauses.length === 0 ? [undefined] : []].map((clause, index): Written => {
    const own = count === 1 ? name : `${name}_c${index}`;
    return { name: own, fn: target, clause, runs, broken, calls, source: fn({ ...target, name: own }, clause === undefined ? undefined : written(clause)).replaceAll(`${itself(name)}(`, `${own}(`) };
  });
};

// Proves and runs one program, adding what it finds to the tally.
const program = (seed: number, tally: Tally): void => {
  const random = new Random(seed);
  const fns = new Map<string, Fn>();
  const list: Written[] = [];
  for (const helper of helpers) {
    const [first] = writeOne(random, helper, { fns, count: 1 });
    list.push(first);
    fns.set(helper.name, first.fn).set(itself(helper.name), first.fn);
  }
  for (let index = 0; index < targets; index += 1) {
    const result = random.pick<Type>(["i32", "i32", "i32", "Bool", "u8", "i64"]);
    list.push(...writeOne(random, { name: `t${index}`, result, mutating: random.chance(0.6) }, { fns, count: 19 }));
  }
  judge(seed, list, tally);
};

const judge = (seed: number, list: readonly Written[], tally: Tally): void => {
  const source = `${prelude}\n${list.map((each) => each.source).join("\n")}\nfn main(): i32 = 1\n`;
  let proof: ReturnType<typeof prover>;
  try {
    proof = prover(source);
  } catch (error) {
    // Lowering does not yet take some programs the generator writes, contracts or none: a guarded match of a constant, and
    // Some assignments inside a match or a with, whose value lowering then finds beside the assigned places. They are
    // Counted, not judged. A type with spaces, which a tuple's is, must be the first of what was found. An abort beside an
    // Or-pattern makes typing take a whole match for one that does not return.
    if (/pattern cannot match the scrutinee type|type mismatch: expected (?:\S+, found \(|(?<value>\(.+\)), found \(\k<value>, )|type mismatch: expected return !, found return /u.test(String(error))) {
      tally.unlowered += 1;
      return;
    }
    throw new Error(`seed ${seed}: the generated program does not check: ${String(error)}\n${source}`, { cause: error });
  }
  // The prelude's die is the first fn.
  proof.prove(0, false);
  tally.programs += 1;
  const unproved = new Set<string>();
  for (const [index, each] of list.entries()) {
    const helper = helpers.some((found) => found.name === each.name);
    if (each.calls.some((callee) => unproved.has(callee))) {
      if (helper) { unproved.add(each.name); }
      continue;
    }
    tally.fns += 1;
    const contracted = each.clause !== undefined && proof.prove(index + 1, true);
    const accepted = contracted || proof.prove(index + 1, false);
    if (!accepted) {
      if (helper) { unproved.add(each.name); }
      continue;
    }
    check(seed, { each, contracted, source }, tally);
  }
};

const check = (seed: number, { each, contracted, source }: { readonly each: Written; readonly contracted: boolean; readonly source: string }, tally: Tally): void => {
  const found = `seed ${seed}, ${each.name}`;
  if (each.broken !== undefined) { tally.failures.push(`${found}: a where is broken where a value leaves, given ${shown(each.broken)}\n${source}`); }
  if (!contracted || each.clause === undefined) { return; }
  const { clause } = each;
  tally.accepted += 1;
  if (!trivial(clause, each.fn.result)) {
    tally.nontrivial += 1;
    // What the suite's seeds must go on reaching: or-patterns that bind a name, and the fns of a with.
    if (some(each.fn.body, (node) => node.kind === "or" && some(node, (inner) => inner.kind === "bind"))) { tally.binding += 1; }
    if (some(each.fn.body, (node) => node.kind === "get" || node.kind === "abort")) { tally.performing += 1; }
  }
  const wrong = each.runs.find((run) => !holds(clause, run));
  if (wrong !== undefined) { tally.failures.push(`${found}: ensures ${written(clause)} is false, given ${shown([...wrong.given])}, result ${shown(wrong.result)}\n${source}`); }
};

// Fns that bind the values of matches and ifs, each body tried once for each ensures.
const chosenProgram = (seed: number, tally: Tally): void => {
  const random = new Random(seed);
  const list: Written[] = [];
  for (let index = 0; index < targets; index += 1) {
    const target: Fn = { name: `j${index}`, mutating: false, result: random.pick<Type>(["i32", "i32", "i32", "R"]), body: { kind: "die" } };
    const shaped: Fn = { ...target, body: joinBody(random, target) };
    const { runs, broken } = observed(new Map(), shaped, inputs(random, false, sampled));
    const clauses = runs.length === 0 ? [] : [...bounds(runs), ...chosen(random, target.result, runs).slice(0, 6)];
    list.push(...[...clauses, ...clauses.length === 0 ? [undefined] : []].map((clause, own): Written => {
      const called = `${target.name}_c${own}`;
      return { name: called, fn: shaped, clause, runs, broken, calls: [], source: fn({ ...shaped, name: called }, clause === undefined ? undefined : written(clause)) };
    }));
  }
  judge(seed, list, tally);
};

const tried = (seeds: readonly number[], write = program): Tally => {
  const tally: Tally = { programs: 0, unlowered: 0, fns: 0, accepted: 0, nontrivial: 0, binding: 0, performing: 0, failures: [] };
  for (const seed of seeds) { write(seed, tally); }
  return tally;
};

export { chosenProgram, tried };
export type { Tally };

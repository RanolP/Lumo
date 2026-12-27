/* oxlint-disable eslint/max-statements, eslint/no-magic-numbers, unicorn/no-thenable, typescript/prefer-readonly-parameter-types -- a generator is a list of choices: the numbers are their odds */
// Bodies that bind the values of matches and ifs and go on to use them, with the bounds their runs come closest to. They
// Are apart from generate.ts, whose seeds keep writing the programs they did.
import type { Arm, Expression, Fn, Pattern, Random, Statement, Type } from "./language.ts";
import type { Clause, Run } from "./clauses.ts";

// What a match or an if is over, and the i32 names a case of it may give besides constants.
const subjects = ["x", "y", "p", "e"] as const;
const name = (found: string): Expression => ({ kind: "name", name: found });
const number = (value: number): Expression => ({ kind: "literal", value: BigInt(value) });

const literal = (value: number): Pattern => ({ kind: "literal", value: BigInt(value) });
const pair = (first: Pattern, second: Pattern): Pattern => ({ kind: "made", tag: "Pair", fields: [first, second] });
const either = (first: Pattern, second: Pattern): Pattern => ({ kind: "or", alternatives: [first, second] });
const bind: Pattern = { kind: "bind", name: "n" };
const wildcard: Pattern = { kind: "wildcard" };

// The patterns of a subject, each with the names it binds. A wildcard follows them.
const patterns = (subject: typeof subjects[number]): readonly (readonly [Pattern, readonly string[]])[] => {
  if (subject === "x" || subject === "y") { return [[literal(0), []], [literal(1), []], [literal(2), []], [literal(3), []], [either(literal(11), literal(2)), []]]; }
  if (subject === "p") { return [[pair(literal(0), bind), ["n"]], [pair(bind, literal(1)), ["n"]], [either(pair(literal(2), bind), pair(bind, literal(2))), ["n"]], [pair(literal(1), wildcard), []]]; }
  return [[{ kind: "made", tag: "a", fields: [bind] }, ["n"]], [{ kind: "made", tag: "b", fields: [wildcard] }, []], [{ kind: "made", tag: "c", fields: [] }, []]];
};

class Joins {
  private readonly random: Random;
  // Lowering's code grows fast with matches in matches, so a body has a few.
  private nested = 2;
  public constructor(random: Random) { this.random = random; }

  // An arm may abort unless it is one whose abort typing does not yet take: the first, whose type the match takes, one of an
  // Or-pattern, and the fallback after one.
  private given(names: readonly string[], first = false): Expression {
    const choice = this.random.below(10);
    if (choice === 0 && !first) { return { kind: "die" }; }
    if (choice === 1 && this.nested > 0) { return this.chosen(names); }
    if (choice === 2) { return name(this.random.pick(["x", "y", ...names])); }
    if (choice === 3) { return { kind: "binary", operator: "+", type: "i32", left: name(this.random.pick(["x", "y", ...names])), right: number(1) }; }
    if (choice === 4) { return { kind: "project", of: name("p"), index: this.random.below(2), type: "Pair" }; }
    return number(this.random.below(4));
  }

  // A match or an if chain that gives an i32.
  public chosen(names: readonly string[]): Expression {
    this.nested -= 1;
    const count = this.random.below(4) + 1;
    if (this.random.chance(0.4)) {
      let found = this.given(names);
      for (let index = 0; index < count; index += 1) {
        const condition: Expression = { kind: "binary", operator: this.random.pick(["==", "<", "<="] as const), type: "i32", left: name(this.random.pick(["x", "y", ...names])), right: number(this.random.below(3)) };
        found = { kind: "if", condition, then: this.given(names, index === count - 1), otherwise: found };
      }
      return found;
    }
    const subject = this.random.pick(subjects);
    const open = patterns(subject);
    const arms: Arm[] = Array.from({ length: count }, (_unused, index) => {
      const [pattern, bound] = this.random.pick(open);
      const guard: Expression | undefined = this.random.chance(0.2) ? { kind: "binary", operator: "<", type: "i32", left: name(this.random.pick(["x", ...bound])), right: number(2) } : undefined;
      return { pattern, guard, body: bound.length > 0 && this.random.chance(0.4) ? name(bound[0]) : this.given([...names, ...bound], index === 0 || pattern.kind === "or") };
    });
    return { kind: "match", subject: name(subject), arms: [...arms, { pattern: { kind: "wildcard" }, guard: undefined, body: this.given(names, true) }] };
  }

  // Up to three values chosen in sequence, and a result over them.
  public body(result: Type): Expression {
    const statements: Statement[] = [];
    const names: string[] = [];
    for (let index = this.random.below(3); index >= 0; index -= 1) {
      this.nested = 2;
      statements.push({ kind: "let", name: `c${names.length}`, type: "i32", value: this.chosen(names) });
      names.push(`c${names.length}`);
    }
    const [first] = names;
    const last = names.at(-1) ?? first;
    if (result === "R") {
      // A where the chosen value must meet: from a constant, or from the value itself.
      const from: Expression = this.random.chance(0.5) ? number(0) : { kind: "literal", value: BigInt(this.random.below(3)) };
      const to: Expression = { kind: "if", condition: { kind: "binary", operator: "<=", type: "i32", left: name(last), right: number(2) }, then: number(2), otherwise: number(3) };
      return { kind: "block", statements, result: { kind: "made", tag: "R", fields: [from, to], order: [0, 1] } };
    }
    let sum = name(first);
    for (const next of names.slice(1)) { sum = { kind: "binary", operator: this.random.chance(0.8) ? "+" : "-", type: "i32", left: sum, right: name(next) }; }
    return { kind: "block", statements, result: sum };
  }
}

const written = (value: bigint): Clause["either"][number]["right"] => ({ kind: "literal", value });
const atMost = (value: bigint): Clause => ({ premise: undefined, either: [{ operator: "<=", left: { kind: "return" }, right: written(value) }] });
const atLeast = (value: bigint): Clause => ({ premise: undefined, either: [{ operator: "<=", left: written(value), right: { kind: "return" } }] });

// The tightest bounds the runs show, and each one step past what they show, which is false.
const bounds = (runs: readonly Run[]): readonly Clause[] => {
  const results = runs.map((run) => run.result).filter((value) => typeof value === "bigint").toSorted((left, right) => Number(left - right));
  if (results.length === 0) { return []; }
  const [least] = results;
  const [most] = results.toReversed();
  // Lumo writes no negative literal.
  return [...[most, most - 1n, most + 2n].filter((value) => value >= 0n).map((value) => atMost(value)), ...[least, least + 1n].filter((value) => value >= 0n).map((value) => atLeast(value))];
};

const joinBody = (random: Random, { result }: Pick<Fn, "result">): Expression => new Joins(random).body(result);

export { bounds, joinBody };

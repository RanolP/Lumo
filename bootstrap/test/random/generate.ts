/* oxlint-disable eslint/no-magic-numbers, eslint/id-length, eslint/max-statements, unicorn/no-thenable, oxc/no-accumulating-spread, typescript/prefer-readonly-parameter-types -- a generator is a list of choices: the numbers are their odds */
// Well-typed bodies over the names in scope.
import type { Arm, Expression, Parameter, Pattern, Random, Statement, Type } from "./language.ts";
import { pattern, tagsOf } from "./patterns.ts";

interface Scope {
  readonly names: readonly Parameter[];
  // The fns that may be called, with their results.
  readonly callees: readonly { readonly name: string; readonly result: Type; readonly mutating: boolean; readonly recursive: boolean }[];
  readonly mutating: boolean;
  readonly depth: number;
  // The with fns in reach, and the type an abort in reach gives its block.
  readonly performs: boolean;
  readonly stops: Type | undefined;
}

const deepest = 3;
// Names the compiler makes up for itself are among them.
const bindable = ["m", "n", "field", "element", "value", "result"];
const isInteger = (type: Type): boolean => type === "i32" || type === "i64" || type === "u8";

class Generator {
  private readonly random: Random;
  private fresh = 0;
  // Lowering's code grows fast with matches in matches, so a body has a few.
  private matches = 3;
  public constructor(random: Random) { this.random = random; }

  public expression(type: Type, scope: Scope): Expression {
    if (scope.depth >= deepest || this.random.chance(0.3)) { return this.atom(type, scope); }
    const inner = { ...scope, depth: scope.depth + 1 };
    const choice = this.random.below(8);
    if (choice === 0) { return { kind: "if", condition: this.expression("Bool", inner), then: this.expression(type, inner), otherwise: this.expression(type, inner) }; }
    if (choice <= 3 && this.matches > 0) { return this.match(type, inner); }
    if (choice === 4) { return this.call(type, inner) ?? this.built(type, inner); }
    if (choice === 5) { return this.block(type, inner); }
    return this.built(type, inner);
  }

  public statements(scope: Scope, count: number, result: Type): { readonly statements: readonly Statement[]; readonly scope: Scope } {
    const statements: Statement[] = [];
    let after = scope;
    for (let index = 0; index < count; index += 1) {
      const next = this.statement(after, result);
      statements.push(next);
      if (next.kind === "let") { after = { ...after, names: [...after.names.filter((each) => each.name !== next.name), { name: next.name, type: next.type }] }; }
      if (next.kind === "get") { after = { ...after, performs: true }; }
      if (next.kind === "abort") { after = { ...after, stops: result }; }
    }
    return { statements, scope: after };
  }

  private statement(scope: Scope, result: Type): Statement {
    if (scope.stops !== undefined && this.random.chance(0.35)) { return { kind: "stop", condition: this.expression("Bool", { ...scope, depth: 2 }) }; }
    if (this.random.chance(0.12)) { return { kind: "abort", value: this.expression(result, { ...scope, performs: false, stops: undefined, mutating: false, depth: 1 }) }; }
    const choice = this.random.below(scope.mutating ? 10 : 6);
    if (choice === 0) { return { kind: "require", condition: this.expression("Bool", { ...scope, depth: 2 }) }; }
    if (choice === 1) { return { kind: "get", get: this.expression("i32", { ...scope, performs: false, stops: undefined, mutating: false, depth: 1 }), other: this.random.chance(0.5) ? { kind: "die" } : this.expression("i32", { ...scope, performs: false, stops: undefined, mutating: false, depth: 1 }) }; }
    if (choice >= 6) { return this.mutation(scope); }
    this.fresh += 1;
    const type = this.random.pick<Type>(["i32", "Bool", "i32", "Pair", "R", "E", "u8"]);
    return { kind: "let", name: `l${this.fresh}`, type, value: this.expression(type, scope) };
  }

  private mutation(scope: Scope): Statement {
    if (this.random.chance(0.3)) { return { kind: "when", condition: this.expression("Bool", { ...scope, depth: 2 }), statements: [this.assignment(scope)] }; }
    return this.assignment(scope);
  }

  private assignment(scope: Scope): Statement {
    const inner = { ...scope, depth: 2 };
    if (this.random.chance(0.3)) { return { kind: "assign", name: "v", field: undefined, value: this.expression("i32", inner) }; }
    if (this.random.chance(0.2)) { return { kind: "assign", name: "q", field: undefined, value: this.expression("R", inner) }; }
    return { kind: "assign", name: "q", field: this.random.below(2), value: this.expression("u8", inner) };
  }

  private atom(type: Type, scope: Scope): Expression {
    const found: Expression[] = scope.names.filter((each) => each.type === type).map((each) => ({ kind: "name", name: each.name }));
    for (const each of scope.names) {
      if (each.type === "Pair" && type === "i32") { found.push({ kind: "project", of: { kind: "name", name: each.name }, index: this.random.below(2), type: "Pair" }); }
      if (each.type === "R" && type === "u8") { found.push({ kind: "project", of: { kind: "name", name: each.name }, index: this.random.below(2), type: "R" }); }
    }
    if (scope.performs && type === "i32" && this.random.chance(0.4)) { return { kind: "perform", operation: this.random.chance(0.8) ? "get" : "other" }; }
    if (found.length > 0 && this.random.chance(0.75)) { return this.random.pick(found); }
    return this.constant(type);
  }

  private constant(type: Type): Expression {
    if (type === "Bool") { return { kind: "literal", value: this.random.chance(0.5) }; }
    if (isInteger(type)) { return { kind: "literal", value: BigInt(this.random.below(3)) }; }
    const low = this.random.below(3);
    if (type === "Pair") { return { kind: "made", tag: "Pair", fields: [this.constant("i32"), this.constant("i32")], order: [0, 1] }; }
    if (type === "R") { return { kind: "made", tag: "R", fields: [{ kind: "literal", value: BigInt(low) }, { kind: "literal", value: BigInt(low + this.random.below(2)) }], order: [0, 1] }; }
    return this.random.chance(0.5) ? { kind: "made", tag: "c", fields: [], order: [] } : { kind: "made", tag: "a", fields: [this.constant("i32")], order: [0] };
  }

  private built(type: Type, scope: Scope): Expression {
    if (type === "Bool") { return this.boolean(scope); }
    if (isInteger(type)) { return this.random.chance(0.4) ? { kind: "binary", operator: this.random.chance(0.5) ? "+" : "-", type, left: this.expression(type, scope), right: this.atom(type, scope) } : this.atom(type, scope); }
    if (type === "Pair") { return { kind: "made", tag: "Pair", fields: [this.expression("i32", scope), this.expression("i32", scope)], order: [0, 1] }; }
    if (type === "R") { return this.ranged(scope); }
    const tag = this.random.pick(tagsOf("E"));
    const fields = tag === "c" ? [] : [this.expression(tag === "a" ? "i32" : "Bool", scope)];
    return { kind: "made", tag: tag === "Pair" || tag === "R" ? "c" : tag, fields, order: fields.map((_field, index) => index) };
  }

  // A struct with a where, its fields written in either order.
  private ranged(scope: Scope): Expression {
    // Mostly one value for both, so that the where is often provable.
    const first = this.expression("u8", scope);
    const fields = [first, this.random.chance(0.65) && (first.kind === "name" || first.kind === "literal" || first.kind === "project") ? first : this.expression("u8", scope)];
    return this.random.chance(0.5) ? { kind: "made", tag: "R", fields, order: [0, 1] } : { kind: "made", tag: "R", fields, order: [1, 0] };
  }

  private boolean(scope: Scope): Expression {
    const choice = this.random.below(4);
    if (choice === 0) { return { kind: "not", operand: this.expression("Bool", scope) }; }
    if (choice === 1) { return { kind: "binary", operator: this.random.chance(0.5) ? "&&" : "||", type: "Bool", left: this.expression("Bool", scope), right: this.expression("Bool", scope) }; }
    const type = this.random.pick<Type>(["i32", "i32", "u8", "i64"]);
    return { kind: "binary", operator: this.random.pick(["==", "!=", "<", "<="] as const), type, left: this.atom(type, scope), right: this.expression(type, scope) };
  }

  private call(type: Type, scope: Scope): Expression | undefined {
    const open = scope.callees.filter((each) => each.result === type && (!each.mutating || scope.mutating));
    if (open.length === 0) { return undefined; }
    const callee = this.random.pick(open);
    const types: readonly Type[] = ["i32", "i32", "i64", "Bool", "Pair", "E", "R"];
    const given = types.map((each) => this.expression(each, { ...scope, depth: deepest - 1 }));
    // A recursive call counts k down, under `k > 0`.
    const fuel: Expression = callee.recursive ? { kind: "binary", operator: "-", type: "u8", left: { kind: "name", name: "k" }, right: { kind: "literal", value: 1n } } : { kind: "name", name: "k" };
    const call: Expression = { kind: "call", callee: callee.name, arguments: [...given, fuel], muts: callee.mutating ? ["v", "q"] : [] };
    return callee.recursive ? { kind: "if", condition: { kind: "binary", operator: "<", type: "u8", left: { kind: "literal", value: 0n }, right: { kind: "name", name: "k" } }, then: call, otherwise: this.atom(type, scope) } : call;
  }

  private block(type: Type, scope: Scope): Expression {
    const { statements, scope: after } = this.statements({ ...scope, mutating: false }, 1, type);
    return { kind: "block", statements, result: this.expression(type, after) };
  }

  // A guarded match of a constant does not lower yet, so a subject and a guard written out give way to a parameter.
  private computed(type: Type, scope: Scope): Expression {
    const found = this.expression(type, scope);
    if (found.kind !== "literal" && found.kind !== "made") { return found; }
    const names: Readonly<Partial<Record<Type, string>>> = { Pair: "p", E: "e", R: "r", Bool: "b", i32: "x", u8: "k" };
    return { kind: "name", name: names[type] ?? "x" };
  }

  // A match of a parameter as it was given, which an ensures can speak of.
  public matched(type: Type, scope: Scope): Expression {
    const subject = this.random.pick([["Pair", "p"], ["Pair", "p"], ["E", "e"], ["R", "r"]] as const);
    return this.over({ type: subject[0], subject: { kind: "name", name: subject[1] } }, type, scope);
  }

  // A fn of a with that hands a callee a struct whose where only the block's own test makes hold, on either side of the
  // Call that runs it.
  public deferred(scope: Scope): readonly Statement[] {
    const callee = scope.callees.find((each) => each.result === "i32" && !each.mutating && !each.recursive);
    if (callee === undefined) { return []; }
    const side = (): Expression => this.atom("u8", { ...scope, performs: false });
    const [from, to] = [side(), side()];
    const made: Expression = { kind: "made", tag: "R", fields: [from, to], order: [0, 1] };
    const given: readonly Expression[] = [...(["x", "y", "z", "b", "p", "e"] as const).map((name): Expression => ({ kind: "name", name })), made, { kind: "name", name: "k" }];
    const call: Expression = { kind: "call", callee: callee.name, arguments: given, muts: [] };
    const dead: Expression = { kind: "die" };
    const fns: Statement = this.random.chance(0.5) ? { kind: "get", get: call, other: dead } : { kind: "get", get: dead, other: call };
    const run: Statement = { kind: "let", name: "d", type: "i32", value: { kind: "perform", operation: fns.get === call ? "get" : "other" } };
    const test: Statement = { kind: "require", condition: { kind: "binary", operator: "<=", type: "u8", left: from, right: to } };
    return this.random.chance(0.5) ? [fns, run, test] : [test, fns, run];
  }

  private match(type: Type, scope: Scope): Expression {
    this.matches -= 1;
    const subjectType = this.random.pick<Type>(["Pair", "Pair", "E", "R", "Bool", "i32"]);
    return this.over({ type: subjectType, subject: this.computed(subjectType, { ...scope, depth: deepest - 1 }) }, type, scope);
  }

  private over({ type: subjectType, subject }: { readonly type: Type; readonly subject: Expression }, type: Type, scope: Scope): Expression {
    const arms: Arm[] = [];
    for (let index = this.random.below(2) + 1; index > 0; index -= 1) {
      const arm = this.arm(subjectType, type, scope);
      if (arm !== undefined) { arms.push(arm); }
    }
    arms.push({ pattern: { kind: "wildcard" }, guard: undefined, body: this.expression(type, scope) });
    return { kind: "match", subject, arms };
  }

  private arm(subject: Type, type: Type, scope: Scope): Arm | undefined {
    const bound = this.names(subject);
    const found: Pattern | undefined = pattern(this.random, { type: subject, names: bound, depth: 0 });
    if (found === undefined) { return undefined; }
    const inside = { ...scope, names: [...scope.names.filter((each) => !bound.some((name) => name.name === each.name)), ...bound] };
    const guard = this.random.chance(0.35) ? this.computed("Bool", { ...inside, mutating: false, depth: deepest - 1 }) : undefined;
    // Often the name the pattern bound is what the arm gives.
    const given = bound.find((each) => each.type === type);
    return { pattern: found, guard, body: given !== undefined && this.random.chance(0.5) ? { kind: "name", name: given.name } : this.expression(type, inside) };
  }

  private names(subject: Type): readonly Parameter[] {
    const inner: Readonly<Partial<Record<Type, Type>>> = { Pair: "i32", E: "i32", R: "u8", Bool: "Bool", i32: "i32" };
    return this.random.chance(0.75) ? [{ name: this.random.pick(bindable), type: inner[subject] ?? "i32" }] : [];
  }
}

export { Generator };
export type { Scope };

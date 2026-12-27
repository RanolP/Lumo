/* oxlint-disable import/max-dependencies -- this is where the parts of a proof meet */
/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// Reads a typed expression as a term, collecting the facts that hold once it has run. An expression in a condition is read
// Without running: its integers are mathematical and its calls promise nothing.
import type { Argument, Binding, Condition, Expression, Invariant, MatchArm, Statement } from "#src/lumo/typing/elaborated.ts";
import type { Sort, Term } from "#src/lumo/solver/syntax.ts";
import type { Type, TypeParameter } from "#src/lumo/typing/types.ts";
import { all, any, equal, falsity, given, not, truth } from "#src/lumo/verify/terms.ts";
import { children, integerValue } from "#src/lumo/typing/elaborated.ts";
import { destructure, matching } from "#src/lumo/verify/patterns.ts";
import type { Context } from "#src/lumo/verify/context.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { called } from "#src/lumo/verify/calls.ts";
import { demandWhere } from "#src/lumo/verify/obligation.ts";
import { isBool } from "#src/lumo/verify/sorts.ts";
import { rangeOf } from "#src/lumo/verify/ranges.ts";
import { substitute } from "#src/lumo/typing/types.ts";

type Match = Extract<Expression, { readonly kind: "match" }>;
type Block = Extract<Expression, { readonly kind: "block" }>;
type Closure = Extract<Expression, { readonly kind: "closure" }>;

interface Frame {
  readonly env: Map<Binding, Term>;
  readonly path: readonly Term[];
  // Whether this reads a condition, which runs nothing.
  readonly spec: boolean;
  readonly types: Readonly<ReadonlyMap<TypeParameter, Type>>;
}
interface Scrutinee { readonly term: Term; readonly type: Type; readonly earlier: readonly Term[] }

const start = (): Frame => ({ env: new Map(), path: [], spec: false, types: new Map() });

class Evaluator {
  public readonly context: Context;
  private readonly frame: Frame;

  public constructor(context: Context, frame: Readonly<Frame> = start()) {
    this.context = context;
    this.frame = frame;
  }

  public get path(): readonly Term[] { return this.frame.path; }
  public get spec(): boolean { return this.frame.spec; }

  public under(...conditions: readonly Term[]): Evaluator {
    return new Evaluator(this.context, { ...this.frame, path: [...this.frame.path, ...given(conditions)] });
  }

  // A frame that reads a condition over these values, knowing what is known here.
  public specification(env: Readonly<Map<Binding, Term>>, types: Readonly<ReadonlyMap<TypeParameter, Type>> = this.frame.types): Evaluator {
    return new Evaluator(this.context, { env, path: this.frame.path, spec: true, types });
  }

  public typed(type: Type): Type { return this.frame.types.size === 0 ? type : substitute(type, this.frame.types); }

  public sortOf(type: Type): Sort { return this.context.sorts.of(this.typed(type)); }

  public assume(term: Term, range = false): void {
    this.context.facts.push({ path: this.frame.path, term, range });
  }

  public unknown(name: string, type: Type): Term {
    return this.context.unknown(name, this.sortOf(type));
  }

  // A machine integer is in its type's range.
  public ranged(term: Term, type: Type): void {
    const range = this.frame.spec ? undefined : rangeOf(this.typed(type));
    if (range === undefined) { return; }
    this.assume({ kind: "atMost", left: { kind: "int", value: range[0] }, right: term }, true);
    this.assume({ kind: "atMost", left: term, right: { kind: "int", value: range[1] } }, true);
  }

  // The where of a struct's value, read over its fields.
  private holding(term: Term, type: Type): { readonly name: string; readonly goal: () => Term } | undefined {
    const found = this.typed(type);
    const invariant = this.frame.spec || found.kind !== "enum" ? undefined : this.context.program.invariant(found);
    if (invariant === undefined || found.kind !== "enum") { return undefined; }
    return { name: found.definition.name, goal: () => this.invariantOver(invariant, found, term) };
  }

  private invariantOver({ definition, fields, condition }: Invariant, type: Extract<Type, { readonly kind: "enum" }>, term: Term): Term {
    const sort = this.context.sorts.of(type);
    if (sort.kind !== "data") { throw new Error("internal error: a struct's sort is no data"); }
    const [{ name: variant }] = definition.variants;
    const env = new Map(fields.map((field, index): readonly [Binding, Term] => [field, { kind: "field", data: sort.name, variant, field: this.context.sorts.field(sort.name, variant, index), arg: term }]));
    const types = new Map(definition.typeParameters.map((parameter, index) => [parameter, type.arguments[index]]));
    return this.specification(env, types).condition(condition);
  }

  // A value that comes from elsewhere was checked where it left.
  public entered(term: Term, type: Type): void {
    const holding = this.holding(term, type);
    if (holding !== undefined) { this.assume(holding.goal()); }
  }

  // Proves the where of a value that leaves.
  public leaves(term: Term, type: Type, loc: Loc): void {
    const holding = this.holding(term, type);
    if (holding === undefined) { return; }
    this.context.scoped(() => { demandWhere(this.context, this.frame.path, { goal: holding.goal(), name: holding.name, loc }); });
  }

  // Gives a binding a value of its own name, equal to the term when one is given.
  public bind(binding: Binding, value?: Term): Term {
    const variable = this.unknown(binding.name.replace(/[#$].*$/u, "") || "_", binding.type);
    this.frame.env.set(binding, variable);
    if (value !== undefined) { this.assume(equal(variable, value)); }
    this.ranged(variable, binding.type);
    return variable;
  }

  public set(binding: Binding, value: Term): void { this.frame.env.set(binding, value); }

  public value(expression: Expression): Term {
    switch (expression.kind) {
      case "block": case "match": case "call": case "closure": case "abort": case "assign": { return this.computed(expression); }
      case "integer": case "string": case "unit": case "tuple": case "variant": { return this.written(expression); }
      case "reference": { return this.frame.env.get(expression.binding) ?? this.unknown(expression.binding.name, expression.type); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  // A value written out: a literal or a constructor.
  private written(expression: Extract<Expression, { readonly kind: "integer" | "string" | "unit" | "tuple" | "variant" }>): Term {
    switch (expression.kind) {
      case "integer": { return { kind: "int", value: integerValue(expression.text) }; }
      case "string": { return { kind: "apply", symbol: `string ${JSON.stringify(expression.value)}`, sort: this.sortOf(expression.type), args: [] }; }
      case "unit": { return this.construct(expression.type, "()", []); }
      case "tuple": { return this.construct(expression.type, "tuple", this.values(expression.fields)); }
      case "variant": { return this.construct(expression.type, expression.variant.name, this.values(expression.fields)); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  private computed(expression: Extract<Expression, { readonly kind: "block" | "match" | "call" | "closure" | "abort" | "assign" }>): Term {
    switch (expression.kind) {
      case "block": { return expression.chosen === undefined ? this.block(expression) : this.handled(expression); }
      case "match": { return this.match(expression); }
      case "call": { return this.call(expression); }
      case "closure": { return this.closure(expression); }
      case "abort": { return this.abort(expression); }
      case "assign": { throw new Error("internal error: an assignment reached the prover"); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  private values(fields: readonly Argument[]): readonly Term[] {
    return fields.map(({ expression }) => {
      const term = this.value(expression);
      this.leaves(term, expression.type, expression.loc);
      return term;
    });
  }

  private call(expression: Extract<Expression, { readonly kind: "call" }>): Term {
    const result = called(this, expression, this.values(expression.arguments));
    if (expression.type.kind === "never") { this.stop(); }
    this.entered(result, expression.type);
    return result;
  }

  private construct(type: Type, variant: string, args: readonly Term[]): Term {
    const found = this.typed(type);
    if (found.kind === "enum" && isBool(found.definition)) { return { kind: "bool", value: variant === "true" }; }
    const sort = this.context.sorts.of(found);
    return sort.kind === "data" ? { kind: "construct", data: sort.name, variant, args } : this.unknown(variant, found);
  }

  // Control does not go on from here.
  private stop(): void {
    if (!this.frame.spec) { this.assume(falsity); }
  }

  public statement(statement: Statement): void {
    if (statement.kind === "expressionStatement") { this.value(statement.expression); return; }
    const value = this.value(statement.value);
    if (statement.value.type.kind !== "never") { this.bind(statement.binding, value); }
  }

  private block({ statements, result }: Block): Term {
    for (const statement of statements) { this.statement(statement); }
    return result === undefined ? this.construct({ kind: "unit" }, "()", []) : this.value(result);
  }

  // A with's block may end by an abort, so what is met inside it is forgotten and its value is unknown.
  private handled(block: Block): Term {
    this.context.scoped(() => {
      this.leaves(this.block(block), block.type, block.loc);
      for (const method of (block.chosen ?? []).flatMap((resolution) => resolution.impl.inline ?? [])) { this.body(method.parameters, method.body); }
    });
    const result = this.unknown("with", block.type);
    this.entered(result, block.type);
    return result;
  }

  // A closure's or a with's fn's body, which runs later: what it reads of the enclosing fn leaves here, and what it gives
  // Leaves it.
  private body(parameters: readonly Binding[], body: Expression): void {
    for (const { binding, loc } of this.captured(body)) { this.leaves(this.value({ kind: "reference", binding, loc, type: binding.type, mode: "value" }), binding.type, loc); }
    for (const parameter of parameters) { this.parameter(parameter); }
    this.leaves(this.value(body), body.type, body.loc);
  }

  private captured(expression: Expression): readonly { readonly binding: Binding; readonly loc: Loc }[] {
    if (expression.kind === "reference") { return this.frame.env.has(expression.binding) ? [{ binding: expression.binding, loc: expression.loc }] : []; }
    return children(expression).flatMap((child) => this.captured(child));
  }

  public parameter(binding: Binding): Term {
    const variable = this.bind(binding);
    this.entered(variable, binding.type);
    return variable;
  }

  private closure({ parameters, body, type }: Closure): Term {
    this.context.scoped(() => { this.body(parameters, body); });
    return this.unknown("closure", type);
  }

  private abort({ value, type }: Extract<Expression, { readonly kind: "abort" }>): Term {
    this.leaves(this.value(value), value.type, value.loc);
    this.stop();
    return this.unknown("abort", type);
  }

  // A match of one arm without a guard, as a field access is, is always taken.
  private match(expression: Match): Term {
    const [only] = expression.arms;
    if (expression.arms.length > 1 || only.patterns.length > 1 || only.guard !== undefined) { return this.branches(expression); }
    destructure(this, only.patterns[0], { term: this.value(expression.subject), type: expression.subject.type });
    return this.value(only.body);
  }

  // A Bool match is the term of its arms, so that && and || read back as themselves; another gives a value of its own.
  private branches(expression: Match): Term {
    const direct = this.sortOf(expression.type).kind === "bool" && expression.arms.every(({ body }) => body.type.kind !== "never");
    const result = direct ? undefined : this.unknown("match", expression.type);
    const taken: Term[] = [];
    const values: Term[] = [];
    this.arms(expression, (inside, body) => {
      const value = inside.value(body);
      const path = all(inside.path.slice(this.frame.path.length));
      if (result !== undefined && body.type.kind !== "never") { inside.assume(equal(result, value)); }
      taken.push(path);
      values.push(all([path, value]));
    });
    this.exhaustive(expression, taken);
    if (result === undefined) { return any(values); }
    this.ranged(result, expression.type);
    return result;
  }

  // A match is exhaustive: some arm is taken. That a Bool is true or false needs no saying.
  private exhaustive({ subject, arms }: Match, taken: readonly Term[]): void {
    const trivial = this.sortOf(subject.type).kind === "bool" && arms.every(({ guard }) => guard === undefined);
    if (!trivial && taken.length > 0 && !taken.some((arm) => arm.kind === "bool")) { this.assume({ kind: "or", args: taken }); }
  }

  // Reads each arm where it is taken: its pattern matches, its guard holds and no earlier arm was taken.
  public arms({ subject, arms }: Match, read: (inside: Evaluator, body: Expression) => void): void {
    const term = this.value(subject);
    const earlier: Term[] = [];
    for (const arm of arms) { earlier.push(not(this.arm(arm, { term, type: subject.type, earlier: [...earlier] }, read))); }
  }

  private arm({ patterns, guard, body }: MatchArm, scrutinee: Scrutinee, read: (inside: Evaluator, body: Expression) => void): Term {
    const matches = patterns.map((pattern) => matching(this, pattern, scrutinee));
    const matched: Term = matches.length === 1 ? matches[0] : { kind: "or", args: matches };
    const inside = this.under(...scrutinee.earlier, matched);
    for (const [index, pattern] of patterns.entries()) { destructure(patterns.length === 1 ? inside : inside.under(matches[index]), pattern, scrutinee); }
    const condition = guard === undefined ? truth : inside.value(guard);
    read(inside.under(condition), body);
    return all([matched, condition]);
  }

  // The condition as a term, read in this frame.
  public condition(condition: Condition): Term {
    switch (condition.kind) {
      case "holds": { return this.value(condition.term); }
      case "same": { return equal(this.value(condition.left), this.value(condition.right)); }
      case "both": case "either": { return { kind: condition.kind === "both" ? "and" : "or", args: [this.condition(condition.left), this.condition(condition.right)] }; }
      case "negated": { return not(this.condition(condition.operand)); }
      case "implies": { return { kind: "implies", left: this.condition(condition.premise), right: this.condition(condition.conclusion) }; }
      default: { const exhaustive: never = condition; return exhaustive; }
    }
  }
}

export { Evaluator };

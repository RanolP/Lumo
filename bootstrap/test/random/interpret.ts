/* oxlint-disable eslint/max-classes-per-file, eslint/max-statements, eslint/sort-imports, unicorn/custom-error-definition, unicorn/max-nested-calls, typescript/prefer-readonly-parameter-types, typescript/no-unnecessary-condition -- an interpreter is a case for each tree, and fills in the places it is given */
// Runs a generated fn, apart from the prover and the compiler: what its ensures and every where must hold of.
import { arithmetic, fieldsOf, Halt, leaves, ways } from "./values.ts";
import { parameters, places } from "./language.ts";
import type { Expression, Fn, Statement, Value } from "./language.ts";

// What a with's fns read a mut parameter as: what it holds when they run, or, as the compiler's code does today, what it
// Held on entry.
type Reads = "current" | "entry";
type Places = Map<string, Value>;
type Env = Readonly<ReadonlyMap<string, Value>>;
interface Frame {
  readonly env: Env;
  readonly places: Places;
  readonly entry: Env;
  readonly performs: ((operation: "get" | "other") => Value) | undefined;
  readonly stop: (() => never) | undefined;
}

class Abort extends Error {
  public readonly token: object;
  public readonly value: Value;
  public constructor(token: object, value: Value) {
    super();
    this.token = token;
    this.value = value;
  }
}

const bound = (frame: Frame, bindings: readonly (readonly [string, Value])[]): Frame => ({ ...frame, env: new Map([...frame.env, ...bindings]) });
const steps = 20_000;

class Interpreter {
  private readonly fns: Readonly<ReadonlyMap<string, Fn>>;
  private readonly reads: Reads;
  private left = steps;
  public constructor(fns: Readonly<ReadonlyMap<string, Fn>>, reads: Reads) {
    this.fns = fns;
    this.reads = reads;
  }

  // The result and the mut places' last values.
  public run(fn: Fn, given: readonly Value[]): { readonly result: Value; readonly places: Places } {
    this.left -= 1;
    if (this.left < 0) { throw new Halt(); }
    const env = new Map(parameters.map((parameter, index) => [parameter.name, given[index]]));
    const held: Places = new Map(fn.mutating ? places.map((place, index) => [place.name, given[parameters.length + index]]) : []);
    const result = leaves(this.value(fn.body, { env, places: held, entry: new Map(held), performs: undefined, stop: undefined }));
    for (const value of held.values()) { leaves(value); }
    return { result, places: held };
  }

  private value(expression: Expression, frame: Frame): Value {
    switch (expression.kind) {
      case "literal": { return expression.value; }
      case "name": { return Interpreter.read(expression.name, frame); }
      case "die": { throw new Halt(); }
      case "perform": {
        if (frame.performs === undefined) { throw new TypeError("internal error: nothing performs"); }
        return frame.performs(expression.operation);
      }
      case "project": { return fieldsOf(this.value(expression.of, frame))[expression.index]; }
      case "not": { return this.value(expression.operand, frame) !== true; }
      case "binary": { return this.binary(expression, frame); }
      case "made": { return this.made(expression, frame); }
      case "if": { return this.value(this.value(expression.condition, frame) === true ? expression.then : expression.otherwise, frame); }
      case "match": { return this.match(expression, frame); }
      case "call": { return this.call(expression, frame); }
      case "block": { return this.block(expression.statements, expression.result, frame); }
      default: { const exhaustive: never = expression; return exhaustive; }
    }
  }

  private static read(name: string, { env, places: held }: Frame): Value {
    const found = held.get(name) ?? env.get(name);
    if (found === undefined) { throw new TypeError(`internal error: ${name} has no value`); }
    return found;
  }

  private binary({ operator, type, left, right }: Extract<Expression, { readonly kind: "binary" }>, frame: Frame): Value {
    const first = this.value(left, frame);
    if (operator === "&&") { return first === true && this.value(right, frame) === true; }
    if (operator === "||") { return first === true || this.value(right, frame) === true; }
    return arithmetic(operator, type, [first, this.value(right, frame)]);
  }

  private made({ tag, fields, order }: Extract<Expression, { readonly kind: "made" }>, frame: Frame): Value {
    const values = fields.map((field) => leaves(this.value(field, frame)));
    return { tag, fields: values.map((_value, index) => values[order.indexOf(index)]) };
  }

  private match({ subject, arms }: Extract<Expression, { readonly kind: "match" }>, frame: Frame): Value {
    const value = this.value(subject, frame);
    for (const arm of arms) {
      for (const bindings of ways(arm.pattern, value)) {
        const inside = bound(frame, bindings);
        if (arm.guard === undefined || this.value(arm.guard, inside) === true) { return this.value(arm.body, inside); }
      }
    }
    throw new TypeError("internal error: no arm");
  }

  private call({ callee, arguments: written, muts }: Extract<Expression, { readonly kind: "call" }>, frame: Frame): Value {
    const fn = this.fns.get(callee);
    if (fn === undefined) { throw new TypeError(`internal error: no fn ${callee}`); }
    const given = written.map((argument) => leaves(this.value(argument, frame)));
    const passed = muts.map((name) => leaves(Interpreter.read(name, frame)));
    const { result, places: after } = this.run(fn, [...given, ...passed]);
    for (const [name, value] of after) { frame.places.set(name, value); }
    return result;
  }

  private block(statements: readonly Statement[], result: Expression, frame: Frame): Value {
    const [first, ...rest] = statements;
    if (first === undefined) { return this.value(result, frame); }
    if (first.kind === "let") { return this.block(rest, result, bound(frame, [[first.name, this.value(first.value, frame)]])); }
    if (first.kind === "get" || first.kind === "abort") { return this.with(first, { rest, result }, frame); }
    this.effect(first, frame);
    return this.block(rest, result, frame);
  }

  private effect(statement: Exclude<Statement, { readonly kind: "let" | "get" | "abort" }>, frame: Frame): void {
    if (statement.kind === "assign") { this.assign(statement, frame); return; }
    const holds = this.value(statement.condition, frame) === true;
    if (statement.kind === "when" && holds) { for (const each of statement.statements) { if (each.kind === "assign") { this.assign(each, frame); } } }
    if (statement.kind === "require" && !holds) { throw new Halt(); }
    if (statement.kind === "stop" && holds) {
      if (frame.stop === undefined) { throw new TypeError("internal error: nothing stops"); }
      frame.stop();
    }
  }

  private assign({ name, field, value }: Extract<Statement, { readonly kind: "assign" }>, frame: Frame): void {
    const given = this.value(value, frame);
    if (field === undefined) { frame.places.set(name, given); return; }
    const whole = Interpreter.read(name, frame);
    frame.places.set(name, { tag: "R", fields: fieldsOf(whole).map((old, index) => index === field ? given : old) });
  }

  private with(statement: Extract<Statement, { readonly kind: "get" | "abort" }>, { rest, result }: { readonly rest: readonly Statement[]; readonly result: Expression }, frame: Frame): Value {
    // A with's fn runs in the scope of the with.
    const scope = (): Frame => ({ ...frame, places: this.reads === "current" ? frame.places : new Map(frame.entry) });
    if (statement.kind === "get") {
      const performs = (operation: "get" | "other"): Value => leaves(this.value(statement[operation], scope()));
      return leaves(this.block(rest, result, { ...frame, performs }));
    }
    const token = {};
    const before = new Map(frame.places);
    const stop = (): never => { throw new Abort(token, leaves(this.value(statement.value, scope()))); };
    try {
      return leaves(this.block(rest, result, { ...frame, stop }));
    } catch (error) {
      if (!(error instanceof Abort) || error.token !== token) { throw error; }
      for (const [name, value] of before) { frame.places.set(name, leaves(value)); }
      return error.value;
    }
  }
}

export { Interpreter };
export type { Reads };

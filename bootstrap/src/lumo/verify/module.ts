/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// Proves the ensures of one module's fns: at each place a fn returns, the facts known there imply each clause.
import type { Clause, ElaboratedFunction, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import { children, termsOf } from "#src/lumo/typing/elaborated.ts";
import type { Answer } from "#src/lumo/solver/solve.ts";
import { Context } from "#src/lumo/verify/context.ts";
import { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Program } from "#src/lumo/verify/context.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import { equal } from "#src/lumo/verify/terms.ts";
import { print } from "#src/lumo/verify/print.ts";
import { solve } from "#src/lumo/solver/solve.ts";

// How a loc within the module is written in a message.
type Written = (loc: Loc) => string;

const unprovable = "contracts cannot be proved yet, so ensures and where are not accepted";
const refuse = (loc: Loc, message: string): never => { throw new LumoSyntaxError(loc, message); };

// The ensures written where nothing proves them: in a with's fns.
const unproved = (expression: Expression): void => {
  if (expression.kind === "block") {
    for (const method of (expression.chosen ?? []).flatMap((resolution) => resolution.impl.inline ?? [])) {
      const clause = method.contract?.clauses.at(0);
      if (clause !== undefined) { refuse(clause.loc, unprovable); }
      unproved(method.body);
    }
  }
  for (const child of children(expression)) { unproved(child); }
};

const refuseUnproved = ({ functions, operationContracts, invariants }: ElaboratedModule): void => {
  const loc = invariants.at(0)?.condition.loc ?? operationContracts.at(0)?.contract.clauses.at(0)?.loc;
  if (loc !== undefined) { refuse(loc, unprovable); }
  for (const fn of functions) { unproved(fn.body); }
};

// A mut or let parameter has a value on entry and another on return, and which one an ensures means is undecided.
const refuseModes = ({ contract }: ElaboratedFunction): void => {
  const read = (expression: Expression, loc: Loc): void => {
    if (expression.kind === "reference" && expression.binding.mode !== undefined) { refuse(loc, `an ensures cannot yet read the ${expression.binding.mode} parameter ${expression.binding.name}`); }
    for (const child of children(expression)) { read(child, loc); }
  };
  for (const clause of contract?.clauses ?? []) {
    for (const term of termsOf(clause.condition)) { read(term, clause.loc); }
  }
};

// A return: where it is, the frame that reaches it and the value it gives.
interface Return { readonly at: Evaluator; readonly value: Term; readonly loc: Loc }

class Proof {
  private readonly context: Context;
  private readonly fn: ElaboratedFunction;
  private readonly contract: NonNullable<ElaboratedFunction["contract"]>;
  private readonly written: Written;
  private readonly parameters = new Map<NonNullable<ElaboratedFunction["contract"]>["result"], Term>();

  public constructor(context: Context, { fn, written }: { readonly fn: ElaboratedFunction; readonly written: Written }) {
    this.context = context;
    this.fn = fn;
    this.contract = fn.contract ?? { parameters: [], result: fn.binding, clauses: [] };
    this.written = written;
  }

  public run(): void {
    const start = new Evaluator(this.context);
    for (const parameter of this.contract.parameters) { this.parameters.set(parameter, start.bind(parameter)); }
    this.tail(start, this.fn.body);
  }

  // Each path to a return is proved on its own, so that an error names the one that fails.
  private tail(at: Evaluator, expression: Expression): void {
    if (expression.type.kind === "never") { return; }
    if (expression.kind === "match") {
      this.context.scoped(() => { at.arms(expression, (inside, body) => { this.context.scoped(() => { this.tail(inside, body); }); }); });
      return;
    }
    if (expression.kind === "block" && expression.chosen === undefined && expression.result !== undefined) {
      this.after(at, expression.statements, expression.result);
      return;
    }
    this.returns({ at, value: at.value(expression), loc: expression.loc });
  }

  private after(at: Evaluator, statements: readonly Parameters<Evaluator["statement"]>[0][], result: Expression): void {
    for (const statement of statements) { at.statement(statement); }
    this.tail(at, result);
  }

  // A fn with mut or let parameters returns their final values after its own.
  private result({ at, value }: Return): Term {
    if (this.fn.signature.modes === undefined && this.contract.parameters.every((parameter) => parameter.mode === undefined)) { return value; }
    const result = at.bind(this.contract.result);
    const sort = this.context.sorts.of(this.fn.signature.result);
    if (sort.kind === "data") { at.assume(equal(result, { kind: "field", data: sort.name, variant: "tuple", field: "0", arg: value })); }
    return result;
  }

  private returns(point: Return): void {
    const spec = point.at.specification(new Map([...this.parameters, [this.contract.result, this.result(point)]]));
    for (const clause of this.contract.clauses) { spec.assume(this.established(spec, clause, point)); }
  }

  private established(spec: Evaluator, clause: Clause, point: Return): Term {
    const goal = spec.condition(clause.condition);
    const { path } = point.at;
    const facts = [...path, ...this.context.facts.map((fact): Term => fact.path.length === 0 ? fact.term : { kind: "implies", left: { kind: "and", args: fact.path }, right: fact.term })];
    const answer = solve({ datas: this.context.sorts.datas(), facts, goal });
    return answer.proved ? goal : this.report(clause, point, answer);
  }

  // What is known where a return is reached, less the ranges of types.
  private known({ path }: Evaluator): readonly Term[] {
    return [...path, ...this.context.facts.filter((fact) => !fact.range && fact.path.every((condition, index) => path[index] === condition)).map((fact) => fact.term)];
  }

  private report(clause: Clause, point: Return, answer: Extract<Answer, { readonly proved: false }>): never {
    const known = this.known(point.at);
    const listed = [...new Set(known.map((term) => print(term, this.context, true)))];
    const why = answer.reason === "step limit" ? `is not decided: step limit reached after ${answer.steps} steps` : "is not established";
    const name = clause.name === undefined ? "" : ` ${clause.name}`;
    return refuse(clause.loc, `ensures${name} ${why} at the return at ${this.written(point.loc)}; known there:${listed.map((fact) => `\n    ${fact}`).join("")}`);
  }
}

/**
 * Proves a module's contracts, throwing at the first clause some return does not establish.
 * @param {ElaboratedModule} module - The module, its mut and let places threaded into values.
 * @param {Program} program - The ensures it may call on and which fns are stable.
 * @param {Written} written - How a loc is written in a message.
 */
const verifyModule = (module: ElaboratedModule, program: Program, written: Written): void => {
  refuseUnproved(module);
  for (const fn of module.functions) {
    if (fn.contract !== undefined) {
      refuseModes(fn);
      new Proof(new Context(program), { fn, written }).run();
    }
  }
};

export { verifyModule };
export type { Written };
export type { Promise_ } from "#src/lumo/verify/context.ts";

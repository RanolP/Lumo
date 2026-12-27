/* oxlint-disable typescript/prefer-readonly-parameter-types -- a proof fills in the frames, facts and sorts it is given */
// Proves the contracts of one module's fns: at each place a fn returns, the facts known there imply each clause, and
// Wherever a struct's value leaves, its where.
import type { Clause, ElaboratedFunction, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import { children, termsOf } from "#src/lumo/typing/elaborated.ts";
import { decide, explain } from "#src/lumo/verify/obligation.ts";
import { Context } from "#src/lumo/verify/context.ts";
import { Evaluator } from "#src/lumo/verify/evaluate.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import type { Program } from "#src/lumo/verify/context.ts";
import type { Term } from "#src/lumo/solver/syntax.ts";
import type { Type } from "#src/lumo/typing/types.ts";
import { equal } from "#src/lumo/verify/terms.ts";
import { holdsInvariant } from "#src/lumo/verify/invariants.ts";
import { readArms } from "#src/lumo/verify/arms.ts";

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

const refuseUnproved = ({ functions, operationContracts }: ElaboratedModule): void => {
  const loc = operationContracts.at(0)?.contract.clauses.at(0)?.loc;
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
interface Return { readonly at: Evaluator; readonly value: Term; readonly loc: Loc; readonly type: Type }

class Proof {
  private readonly context: Context;
  private readonly fn: ElaboratedFunction;
  private readonly contract: NonNullable<ElaboratedFunction["contract"]>;
  private readonly parameters = new Map<NonNullable<ElaboratedFunction["contract"]>["result"], Term>();

  public constructor(context: Context, fn: ElaboratedFunction) {
    this.context = context;
    this.fn = fn;
    this.contract = fn.contract ?? { parameters: [], result: fn.binding, clauses: [] };
  }

  public run(): void {
    const start = new Evaluator(this.context);
    for (const parameter of this.contract.parameters) { this.parameters.set(parameter, start.parameter(parameter)); }
    for (const parameter of this.fn.parameters.filter((each) => !this.parameters.has(each))) { start.parameter(parameter); }
    this.tail(start, this.fn.body);
  }

  // Each path to a return is proved on its own, so that an error names the one that fails.
  private tail(at: Evaluator, expression: Expression): void {
    // Nothing returns from here, but what leaves on the way is still checked.
    if (expression.type.kind === "never") {
      at.value(expression);
      return;
    }
    if (expression.kind === "match") {
      this.context.scoped(() => { readArms(at, expression, (inside, body) => { this.context.scoped(() => { this.tail(inside, body); }); }); });
      return;
    }
    if (expression.kind === "block" && expression.chosen === undefined && expression.result !== undefined) {
      this.after(at, expression.statements, expression.result);
      return;
    }
    this.returns({ at, value: at.value(expression), loc: expression.loc, type: expression.type });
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
    point.at.leaves(point.value, point.type, point.loc);
    const spec = point.at.specification(new Map([...this.parameters, [this.contract.result, this.result(point)]]));
    for (const clause of this.contract.clauses) { spec.assume(this.established(spec, clause, point)); }
  }

  private established(spec: Evaluator, clause: Clause, { at, loc }: Return): Term {
    const goal = spec.condition(clause.condition);
    const answer = decide(this.context, at.path, goal);
    if (answer.proved) { return goal; }
    const { why, known } = explain(this.context, at.path, { answer, unsaid: new Set() });
    const name = clause.name === undefined ? "" : ` ${clause.name}`;
    return refuse(clause.loc, `ensures${name} ${why} at the return at ${this.context.program.written(loc)}; ${known}`);
  }
}

// Whether an expression, or one inside it, has a type that holds a struct with a where.
const mentions = (context: Context, expression: Expression): boolean => {
  const at = new Evaluator(context);
  const inline = expression.kind === "block" ? (expression.chosen ?? []).flatMap((resolution) => resolution.impl.inline ?? []).map((method) => method.body) : [];
  return holdsInvariant(at, expression.type) || [...children(expression), ...inline].some((child) => mentions(context, child));
};

const provable = (context: Context, fn: ElaboratedFunction): boolean => fn.contract !== undefined || fn.parameters.some((parameter) => holdsInvariant(new Evaluator(context), parameter.type)) || mentions(context, fn.body);

/**
 * Proves a module's contracts, throwing at the first that is not established.
 * @param {ElaboratedModule} module - The module, its mut and let places threaded into values.
 * @param {Program} program - The ensures it may call on and which fns are stable.
 */
const verifyModule = (module: ElaboratedModule, program: Program): void => {
  refuseUnproved(module);
  for (const fn of module.functions) {
    const context = new Context(program, fn.assigned);
    if (provable(context, fn)) {
      refuseModes(fn);
      new Proof(context, fn).run();
    }
  }
};

export { verifyModule };
export type { Promise_ } from "#src/lumo/verify/context.ts";

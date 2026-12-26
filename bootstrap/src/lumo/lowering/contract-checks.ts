// A contract's terms get the checks a body's get in lowering and in LMIR. For each function, cap operation and struct that
// Has one, this adds a function that evaluates the terms; the linker checks it and leaves it out of the program.
import type { Binding, Clause, Condition, Contract, ElaboratedFunction, ElaboratedModule, Expression, Statement } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, InlineMethod, Resolution, Type } from "#src/lumo/typing/types.ts";
import { capabilityName } from "#src/lumo/lowering/capabilities.ts";
import { children } from "#src/lumo/typing/elaborated.ts";
import { enumName } from "#src/lumo/lowering/signatures.ts";
import { mapChildren } from "#src/lumo/lowering/threading.ts";
import { modeOf } from "#src/lumo/typing/types.ts";

// The end of such a function's name; `#` is in no source name.
const suffix = "#contract";
const unit: Type = { kind: "unit" };

const termsOf = (condition: Condition): readonly Expression[] => {
  switch (condition.kind) {
    case "holds": { return [condition.term]; }
    case "same": { return [condition.left, condition.right]; }
    case "both": case "either": { return [...termsOf(condition.left), ...termsOf(condition.right)]; }
    case "negated": { return termsOf(condition.operand); }
    case "implies": { return [...termsOf(condition.premise), ...termsOf(condition.conclusion)]; }
    default: { const exhaustive: never = condition; return exhaustive; }
  }
};

// Whether a clause written in a with may abort it. LMIR refuses a call after such an abort, a limit of its own that a body
// Meets too, so the terms of one's ensures are not checked here.
const aborts = (expression: Expression): boolean => expression.kind === "abort" || children(expression).some((child) => aborts(child));

// The function bodies with each with's fns evaluating their ensures, noting whether there were any.
class Checked {
  public found = false;
  private readonly moved: Readonly<ReadonlyMap<Binding, Binding>>;

  public constructor(moved: Readonly<ReadonlyMap<Binding, Binding>> = new Map()) { this.moved = moved; }

  public expression(expression: Expression): Expression {
    if (expression.kind === "reference") { return { ...expression, binding: this.moved.get(expression.binding) ?? expression.binding }; }
    if (expression.kind === "closure") { return { ...expression, body: this.expression(expression.body) }; }
    const mapped = mapChildren(expression, (child) => this.expression(child));
    return mapped.kind === "block" && mapped.chosen !== undefined ? { ...mapped, chosen: mapped.chosen.map((resolution) => this.resolution(resolution)) } : mapped;
  }

  public statements(terms: readonly Expression[]): readonly Statement[] {
    return terms.map((term) => ({ kind: "expressionStatement", loc: term.loc, expression: this.expression(term) }));
  }

  // `{ let return = body; term; …; return }`. A body of type ! gives return no value, so its terms are not checked here.
  public ensured(body: Expression, { result, clauses }: Contract): Expression {
    if (body.type.kind === "never") { return this.expression(body); }
    const { loc, mode } = body;
    const statements: readonly Statement[] = [{ kind: "let", loc, binding: result, value: this.expression(body), slotMode: "computation" }, ...this.statements(clauses.flatMap((clause: Readonly<Clause>) => termsOf(clause.condition)))];
    return { kind: "block", loc, mode, type: result.type, statements, result: { kind: "reference", loc, mode: modeOf(result.type), type: result.type, binding: result } };
  }

  private method(method: InlineMethod): InlineMethod {
    if (method.contract === undefined || aborts(method.body)) { return { ...method, body: this.expression(method.body) }; }
    this.found = true;
    return { ...method, body: this.ensured(method.body, method.contract) };
  }

  private resolution(resolution: Resolution): Resolution {
    const { inline } = resolution.impl;
    return inline === undefined ? resolution : { ...resolution, impl: { ...resolution.impl, inline: inline.map((method) => this.method(method)) } };
  }
}

const functionCheck = (fn: ElaboratedFunction): readonly ElaboratedFunction[] => {
  const checked = new Checked();
  const body = fn.contract === undefined ? checked.expression(fn.body) : checked.ensured(fn.body, fn.contract);
  return fn.contract === undefined && !checked.found ? [] : [{ ...fn, binding: { ...fn.binding, name: `${fn.binding.name}${suffix}` }, body }];
};

// What a function that only evaluates terms takes. A let parameter, which nothing here gives a value, is taken as mut: a
// New binding, which the terms' references are moved to.
interface Terms { readonly name: string; readonly typeParameters: FunctionType["typeParameters"]; readonly effects: readonly Type[]; readonly parameters: readonly Binding[]; readonly conditions: readonly Condition[] }
const termsCheck = ({ name, typeParameters, effects, parameters: written, conditions }: Terms): ElaboratedFunction => {
  const taken = new Map(written.flatMap((parameter): readonly (readonly [Binding, Binding])[] => parameter.mode === "let" ? [[parameter, { ...parameter, mode: "mut" }]] : []));
  const parameters = written.map((parameter): Binding => taken.get(parameter) ?? parameter);
  // A signature holds modes only when a parameter has one.
  const modes = parameters.some((parameter) => parameter.mode !== undefined) ? { modes: parameters.map((parameter) => parameter.mode ?? "value") } : {};
  const signature: FunctionType = { kind: "function", typeParameters, parameters: parameters.map((parameter) => parameter.type), ...modes, effects, result: unit };
  const [{ loc }] = conditions;
  const body: Expression = { kind: "block", loc, mode: "value", type: unit, statements: new Checked(taken).statements(conditions.flatMap((condition) => termsOf(condition))), result: undefined };
  return { kind: "function", binding: { kind: "function", name: `${name}${suffix}`, type: signature, loc }, signature, parameters, body, bodySlotMode: "computation", loc };
};

const contractChecks = ({ functions, operationContracts, invariants }: ElaboratedModule): readonly ElaboratedFunction[] => [
  ...functions.flatMap((fn) => functionCheck(fn)),
  ...operationContracts.map(({ capability, operation, contract }) => {
    const signature = capability.operations.find((candidate) => candidate.name === operation)?.signature;
    return termsCheck({ name: `${capabilityName(capability)}#${operation}`, typeParameters: [...capability.typeParameters, ...signature?.typeParameters ?? []], effects: signature?.effects ?? [], parameters: [...contract.parameters, contract.result], conditions: contract.clauses.map((clause) => clause.condition) });
  }),
  ...invariants.map(({ definition, fields, condition }) => termsCheck({ name: enumName(definition), typeParameters: definition.typeParameters, effects: [], parameters: fields, conditions: [condition] })),
];

const isContractCheck = (declaration: { readonly kind: string; readonly name?: string }): boolean => declaration.kind === "functionDeclaration" && declaration.name?.endsWith(suffix) === true;

export { contractChecks, isContractCheck };

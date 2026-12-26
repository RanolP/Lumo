import type { Problem, Sort, Term, VariantReference } from "#src/lumo/solver/syntax.ts";
import type { Datas } from "#src/lumo/solver/datas.ts";
import { illSorted } from "#src/lumo/solver/datas.ts";

const boolSort: Sort = { kind: "bool" };
const intSort: Sort = { kind: "int" };

const sortName = (sort: Sort): string => sort.kind === "bool" || sort.kind === "int" ? sort.kind : `${sort.kind} ${sort.name}`;

type Operator = Exclude<Term, VariantReference | { readonly kind: "apply" | "bool" | "equal" | "int" }>;

const connective = { operand: boolSort, result: boolSort };
const comparison = { operand: intSort, result: boolSort };
const arithmetic = { operand: intSort, result: intSort };
const operators: Readonly<Record<Operator["kind"], { readonly operand: Sort; readonly result: Sort }>> = {
  not: connective, and: connective, or: connective, implies: connective,
  less: comparison, atMost: comparison,
  add: arithmetic, subtract: arithmetic, multiply: arithmetic,
};

const operands = (term: Operator): readonly Term[] => {
  if (term.kind === "not") { return [term.arg]; }
  return "args" in term ? term.args : [term.left, term.right];
};

// Checks every term of a problem, so that what follows trusts sorts, names and arities.
class SortChecker {
  readonly #datas: Readonly<Datas>;
  readonly #symbols = new Map<string, string>();
  // The sorts found, so that a term used in many places is checked once.
  readonly #sorts = new Map<Term, Sort>();

  public constructor(datas: Readonly<Datas>) {
    this.#datas = datas;
  }

  public check({ facts, goal }: Problem): void {
    for (const formula of [...facts, goal]) { this.#expect(formula, boolSort); }
  }

  #expect(term: Term, sort: Sort): void {
    const found = sortName(this.#sortOf(term));
    if (found !== sortName(sort)) { illSorted(`expected ${sortName(sort)}, found ${found} in a ${term.kind} term`); }
  }

  #sortOf(term: Term): Sort {
    const sort = this.#sorts.get(term) ?? this.#infer(term);
    this.#sorts.set(term, sort);
    return sort;
  }

  #infer(term: Term): Sort {
    if (term.kind === "int" || term.kind === "bool") { return term.kind === "int" ? intSort : boolSort; }
    if (term.kind === "apply") { return this.#application(term); }
    return term.kind === "construct" || term.kind === "field" || term.kind === "is" ? this.#datum(term) : this.#operator(term);
  }

  #operator(term: Operator | Extract<Term, { kind: "equal" }>): Sort {
    if (term.kind === "equal") {
      this.#expect(term.right, this.#sortOf(term.left));
      return boolSort;
    }
    const { operand, result } = operators[term.kind];
    for (const arg of operands(term)) { this.#expect(arg, operand); }
    return result;
  }

  #application({ symbol, sort, args }: Extract<Term, { kind: "apply" }>): Sort {
    if (sort.kind === "data") { this.#datas.get(sort.name); }
    const signature = JSON.stringify([...args.map((arg) => sortName(this.#sortOf(arg))), sortName(sort)]);
    const earlier = this.#symbols.get(symbol);
    if (earlier !== undefined && earlier !== signature) { illSorted(`symbol ${symbol} has the signatures ${earlier} and ${signature}`); }
    this.#symbols.set(symbol, signature);
    return sort;
  }

  #datum(term: Extract<Term, VariantReference>): Sort {
    const data: Sort = { kind: "data", name: term.data };
    if (term.kind === "construct") {
      this.#fields(term, term.args);
      return data;
    }
    this.#datas.variant(term);
    this.#expect(term.arg, data);
    return term.kind === "is" ? boolSort : this.#datas.field(term, term.field).field.sort;
  }

  #fields(reference: VariantReference, args: readonly Term[]): void {
    const { fields } = this.#datas.variant(reference);
    if (fields.length !== args.length) { illSorted(`${reference.data}.${reference.variant} takes ${fields.length} fields, given ${args.length}`); }
    for (const [index, arg] of args.entries()) { this.#expect(arg, fields[index].sort); }
  }
}

export { boolSort, intSort, SortChecker };

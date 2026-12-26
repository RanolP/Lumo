// Decides a problem over small domains by trying every interpretation. It shares nothing with the solver but the types of
// Its input, so that the two err independently.
import type { DataDeclaration, Problem, Sort, Term } from "#src/lumo/solver/syntax.ts";

// An int, a bool, an element of an opaque sort, or a datum.
type Value = bigint | boolean | number | { readonly variant: string; readonly fields: readonly Value[] };

interface Domain {
  readonly datas: readonly DataDeclaration[];
  readonly ints: readonly bigint[];
  readonly opaques: readonly number[];
}

// A point of a function that an evaluation needed and nothing had chosen.
interface Missing { readonly point: string; readonly sort: Sort }

const show = (value: Value): string => typeof value === "object" ? `${value.variant}(${value.fields.map((field) => show(field)).join(",")})` : `${typeof value}:${value}`;

const variantsOf = ({ datas }: Domain, name: string): DataDeclaration["variants"] => datas.find((data) => data.name === name)?.variants ?? [];

const valuesOf = (domain: Domain, sort: Sort): readonly Value[] => {
  if (sort.kind === "bool") { return [false, true]; }
  if (sort.kind === "int") { return domain.ints; }
  if (sort.kind === "opaque") { return domain.opaques; }
  return variantsOf(domain, sort.name).flatMap(({ name, fields }) => {
    let tuples: readonly (readonly Value[])[] = [[]];
    for (const field of fields) {
      const values = valuesOf(domain, field.sort);
      tuples = tuples.flatMap((tuple) => values.map((value) => tuple.toSpliced(tuple.length, 0, value)));
    }
    return tuples.map((tuple) => ({ variant: name, fields: tuple }));
  });
};

type Of<Kind extends Term["kind"]> = Extract<Term, { readonly kind: Kind }>;

const arithmetic = {
  add: (left: bigint, right: bigint): Value => left + right,
  subtract: (left: bigint, right: bigint): Value => left - right,
  multiply: (left: bigint, right: bigint): Value => left * right,
  less: (left: bigint, right: bigint): Value => left < right,
  atMost: (left: bigint, right: bigint): Value => left <= right,
};

// The value of terms under a partial choice of the functions, undefined where that does not yet decide it.
class Evaluation {
  readonly #domain: Domain;
  readonly #chosen: Readonly<ReadonlyMap<string, Value>>;
  public missing: Missing | undefined = undefined;

  public constructor(domain: Domain, chosen: Readonly<ReadonlyMap<string, Value>>) {
    this.#domain = domain;
    this.#chosen = chosen;
  }

  #lookup(point: string, sort: Sort): Value | undefined {
    const value = this.#chosen.get(point);
    if (value === undefined) { this.missing ??= { point, sort }; }
    return value;
  }

  #all(terms: readonly Term[]): Value[] | undefined {
    const values = terms.map((term) => this.value(term));
    return values.every((value) => value !== undefined) ? values : undefined;
  }

  // False if any is `dominant`, unknown if any is unknown, and otherwise its negation: "and" with false, "or" with true.
  #junction(terms: readonly Term[], dominant: boolean): boolean | undefined {
    const values = new Set(terms.map((term) => this.value(term)));
    if (values.has(dominant)) { return dominant; }
    return values.has(undefined) ? undefined : !dominant;
  }

  public value(term: Term): Value | undefined {
    if (term.kind === "int" || term.kind === "bool") { return term.value; }
    if (term.kind === "apply") { return this.#application(term); }
    return term.kind === "construct" || term.kind === "field" || term.kind === "is" || term.kind === "not" ? this.#unary(term) : this.#operator(term);
  }

  #operator(term: Exclude<Term, Of<"apply"> | Of<"bool"> | Of<"construct"> | Of<"field"> | Of<"int"> | Of<"is"> | Of<"not">>): Value | undefined {
    if (!("left" in term)) { return this.#junction(term.args, term.kind === "or"); }
    return term.kind === "implies" ? this.#junction([{ kind: "not", arg: term.left }, term.right], true) : this.#binary(term);
  }

  #application({ symbol, sort, args }: Of<"apply">): Value | undefined {
    const values = this.#all(args);
    return values === undefined ? undefined : this.#lookup(`${symbol} ${values.map((value) => show(value)).join(" ")}`, sort);
  }

  #unary(term: Of<"construct"> | Of<"field"> | Of<"is"> | Of<"not">): Value | undefined {
    if (term.kind === "construct") {
      const fields = this.#all(term.args);
      return fields === undefined ? undefined : { variant: term.variant, fields };
    }
    const value = this.value(term.arg);
    if (value === undefined) { return undefined; }
    return term.kind === "not" ? value !== true : this.#inspect(term, value);
  }

  #inspect(term: Of<"field"> | Of<"is">, value: Value): Value | undefined {
    if (typeof value !== "object") { throw new TypeError("not a datum"); }
    return term.kind === "is" ? value.variant === term.variant : this.#field(term, value);
  }

  #field({ data, variant, field }: Of<"field">, value: Extract<Value, object>): Value | undefined {
    const fields = variantsOf(this.#domain, data).find(({ name }) => name === variant)?.fields ?? [];
    const index = fields.findIndex(({ name }) => name === field);
    return value.variant === variant ? value.fields[index] : this.#lookup(`${data}.${variant}.${field} ${show(value)}`, fields[index].sort);
  }

  #binary(term: Of<"add" | "atMost" | "equal" | "less" | "multiply" | "subtract">): Value | undefined {
    const [left, right] = [this.value(term.left), this.value(term.right)];
    if (left === undefined || right === undefined) { return undefined; }
    if (term.kind === "equal") { return show(left) === show(right); }
    if (typeof left !== "bigint" || typeof right !== "bigint") { throw new TypeError("not an int"); }
    return arithmetic[term.kind](left, right);
  }
}

// What the choice so far decides: that no extension is a countermodel, that this one is, or the point to choose next.
const examine = (evaluation: Readonly<Evaluation>, { facts, goal }: Problem): boolean | Missing => {
  const values = facts.map((fact) => evaluation.value(fact));
  if (values.includes(false) || evaluation.value(goal) === true) { return false; }
  return evaluation.missing ?? true;
};

// Whether some interpretation makes every fact true and the goal false.
const hasCountermodel = (domain: Domain, problem: Problem, chosen: Readonly<Map<string, Value>> = new Map()): boolean => {
  const examined = examine(new Evaluation(domain, chosen), problem);
  if (typeof examined === "boolean") { return examined; }
  const { point, sort } = examined;
  const found = valuesOf(domain, sort).some((value) => hasCountermodel(domain, problem, chosen.set(point, value)));
  chosen.delete(point);
  return found;
};

export { hasCountermodel };
export type { Domain };

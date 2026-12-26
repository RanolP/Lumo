import type { DataDeclaration, Sort, Term } from "#src/lumo/solver/syntax.ts";
import type { Answer } from "#src/lumo/solver/solve.ts";
import { solve } from "#src/lumo/solver/solve.ts";

// The solver's input written as s-expressions, for its tests: (<= (+ at n) len), (Option.some? got), (List.cons.head l).

// A sort is Bool, Int, the name of a declared data, or else the name of an opaque sort.
interface Vocabulary {
  readonly datas?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, string>>>>>>;
  readonly symbols: Readonly<Record<string, string>>;
}

type Expression = string | readonly Expression[];

interface Question { readonly facts: readonly string[]; readonly goal: string }

const sortNamed = ({ datas = {} }: Vocabulary, name: string): Sort => {
  if (name === "Bool" || name === "Int") { return name === "Bool" ? { kind: "bool" } : { kind: "int" }; }
  return name in datas ? { kind: "data", name } : { kind: "opaque", name };
};

const declarations = (vocabulary: Vocabulary): readonly DataDeclaration[] => {
  const { datas = {} } = vocabulary;
  return Object.keys(datas).map((data) => ({
    name: data,
    variants: Object.keys(datas[data]).map((variant) => ({
      name: variant,
      fields: Object.keys(datas[data][variant]).map((field) => ({ name: field, sort: sortNamed(vocabulary, datas[data][variant][field]) })),
    })),
  }));
};

// The lists still open while reading, the outermost holding the whole expression.
class Reader {
  readonly #open: Expression[][] = [[]];

  public take(token: string): void {
    if (token === "(") {
      this.#open.push([]);
      return;
    }
    const item = token === ")" ? this.#open.pop() : token;
    const list = this.#open.at(-1);
    if (item === undefined || list === undefined) { throw new Error("a parenthesis closes nothing"); }
    list.push(item);
  }

  public finish(): Expression {
    if (this.#open.length !== 1 || this.#open[0].length !== 1) { throw new Error("not one expression"); }
    const [[whole]] = this.#open;
    return whole;
  }
}

const expression = (source: string): Expression => {
  const reader = new Reader();
  for (const token of source.match(/[()]|[^\s()]+/gu) ?? []) { reader.take(token); }
  return reader.finish();
};

type Operator = (args: readonly Term[]) => Term;

const binary = (kind: "add" | "atMost" | "equal" | "implies" | "less" | "multiply" | "subtract"): Operator => ([left, right]) => ({ kind, left, right });
const swapped = (kind: "atMost" | "less"): Operator => ([left, right]) => ({ kind, left: right, right: left });

const operators: ReadonlyMap<string, Operator> = new Map<string, Operator>([
  ["not", ([arg]): Term => ({ kind: "not", arg })],
  ["and", (args): Term => ({ kind: "and", args })],
  ["or", (args): Term => ({ kind: "or", args })],
  ["!=", (args): Term => ({ kind: "not", arg: binary("equal")(args) })],
  ["=>", binary("implies")],
  ["=", binary("equal")],
  ["<", binary("less")],
  ["<=", binary("atMost")],
  [">", swapped("less")],
  [">=", swapped("atMost")],
  ["+", binary("add")],
  ["-", binary("subtract")],
  ["*", binary("multiply")],
  ["true", (): Term => ({ kind: "bool", value: true })],
  ["false", (): Term => ({ kind: "bool", value: false })],
]);

// Data.variant builds, Data.variant? tests, and Data.variant.field reads.
const member = (head: string, args: readonly Term[]): Term => {
  const parts = head.replace("?", "").split(".");
  const [data, variant, field] = parts;
  if (head.endsWith("?")) { return { kind: "is", data, variant, arg: args[0] }; }
  if (parts.length === [data, variant].length) { return { kind: "construct", data, variant, args }; }
  return { kind: "field", data, variant, field, arg: args[0] };
};

// A symbol may carry an identity after "#", as a caller's chosen impl would.
const application = (vocabulary: Vocabulary, symbol: string, args: readonly Term[]): Term => {
  const [name] = symbol.split("#");
  if (!(name in vocabulary.symbols)) { throw new Error(`unknown symbol ${symbol}`); }
  return { kind: "apply", symbol, sort: sortNamed(vocabulary, vocabulary.symbols[name]), args };
};

const headed = (vocabulary: Vocabulary, head: string, args: readonly Term[]): Term => {
  if (/^-?\d+$/u.test(head)) { return { kind: "int", value: BigInt(head) }; }
  const operator = operators.get(head);
  if (operator !== undefined) { return operator(args); }
  return head.includes(".") ? member(head, args) : application(vocabulary, head, args);
};

const term = (vocabulary: Vocabulary, source: Expression): Term => {
  const [head, ...rest] = typeof source === "string" ? [source] : source;
  if (typeof head !== "string") { throw new TypeError("an operator must be a name"); }
  return headed(vocabulary, head, rest.map((each) => term(vocabulary, each)));
};

const read = (vocabulary: Vocabulary, source: string): Term => term(vocabulary, expression(source));

const ask = (vocabulary: Vocabulary, { facts, goal }: Question, stepLimit?: number): Answer =>
  solve({ datas: declarations(vocabulary), facts: facts.map((fact) => read(vocabulary, fact)), goal: read(vocabulary, goal) }, stepLimit);

// "proved", or why not.
const verdict = (vocabulary: Vocabulary, question: Question): string => {
  const answer = ask(vocabulary, question);
  return answer.proved ? "proved" : answer.reason;
};

export { ask, declarations, read, verdict };
export type { Question, Vocabulary };

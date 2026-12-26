// An interpretation of terms over types that are empty, recursive or mutually recursive, with no bound on the values.
import type { Problem, Sort, Term, VariantReference } from "#src/lumo/solver/syntax.ts";
import type { Random } from "./solver-random.ts";
import type { Vocabulary } from "./solver-terms.ts";
import { declarations } from "./solver-terms.ts";

// The first variant of a type with values holds no type that needs it, so that building values ends.
const vocabulary: Vocabulary = {
  datas: {
    Unit: { unit: {} },
    Color: { red: {}, green: {}, blue: {} },
    Nat: { zero: {}, succ: { pred: "Nat" } },
    Odd: { one: {}, odd: { below: "Even" } },
    Even: { even: { below: "Odd" } },
    Pair: { pair: { first: "Color", second: "HoldsBox" } },
    // Two variants with a field each, so that reading one of the other has an argument it must not be taken for.
    Side: { low: { item: "Nat" }, high: { item: "Nat" } },
    Never: {},
    Box: { full: { item: "Never" } },
    Choice: { this: { item: "Never" }, that: { item: "Never" } },
    Loop: { loop: { next: "Loop" } },
    Ping: { ping: { next: "Pong" } },
    Pong: { pong: { next: "Ping" } },
    // Each has a variant no value takes, whose field is how a term of a type without values comes to be.
    HoldsNever: { bare: {}, held: { value: "Never" } },
    HoldsBox: { bare: {}, held: { value: "Box" } },
    HoldsChoice: { bare: {}, held: { value: "Choice" } },
    HoldsLoop: { bare: {}, held: { value: "Loop" } },
    HoldsPing: { bare: {}, held: { value: "Ping" } },
  },
  symbols: {},
};

const datas = declarations(vocabulary);

// Listed by hand, so that nothing here leans on how the solver finds them.
const empty: ReadonlySet<string> = new Set(["Never", "Box", "Choice", "Loop", "Ping", "Pong"]);

const isEmpty = (sort: Sort): boolean => sort.kind === "data" && empty.has(sort.name);

// What a term stands for. A term of a type without values stands for junk: nothing in particular, or a variant of junk.
interface Built { readonly variant: string; readonly fields: readonly Value[] }
type Value = boolean | number | string | Built;

interface Member extends VariantReference { readonly field: string; readonly sort: Sort; readonly index: number }

const variantsOf = (name: string): Problem["datas"][number]["variants"] => datas.find((data) => data.name === name)?.variants ?? [];

const members: readonly Member[] = datas.flatMap(({ name: data, variants }) => variants.flatMap(({ name: variant, fields }) =>
  fields.map(({ name: field, sort }, index) => ({ data, variant, field, sort, index }))));

const sorts: readonly Sort[] = [{ kind: "int" }, { kind: "bool" }, ...datas.map(({ name }): Sort => ({ kind: "data", name }))];

const named = (sort: Sort): string => sort.kind === "data" ? sort.name : sort.kind;

const keyOf = (value: Value): string => JSON.stringify(value);

const ints = 3;
const depths = 3;
const choices = 2;

const variantOf = (value: Value): string | undefined => typeof value === "object" ? value.variant : undefined;

// One interpretation, choosing what a term stands for when it is first asked.
class Interpretation {
  readonly #random: Readonly<Random>;
  readonly #chosen = new Map<string, Value>();

  public constructor(random: Readonly<Random>) {
    this.#random = random;
  }

  #choose(key: string, sort: Sort): Value {
    const value = this.#chosen.get(key) ?? this.#draw(sort, depths);
    this.#chosen.set(key, value);
    return value;
  }

  #draw(sort: Sort, depth: number): Value {
    if (sort.kind === "int") { return this.#random.below(ints); }
    if (sort.kind === "bool") { return this.#random.below(choices) === 0; }
    if (sort.kind !== "data") { throw new Error("no opaque sorts here"); }
    if (isEmpty(sort) && (depth === 0 || variantsOf(sort.name).length === 0 || this.#random.below(choices) === 0)) { return `junk ${this.#random.below(choices)}`; }
    return this.#build(sort, depth);
  }

  #build(sort: Extract<Sort, { kind: "data" }>, depth: number): Built {
    const all = variantsOf(sort.name);
    const possible = isEmpty(sort) ? all : all.filter(({ fields }) => !fields.some((field) => isEmpty(field.sort)));
    const { name, fields } = depth === 0 ? possible[0] : this.#random.pick(possible);
    return { variant: name, fields: fields.map((field) => this.#draw(field.sort, Math.max(depth - 1, 0))) };
  }

  public value(term: Term): Value {
    if (term.kind === "int") { return Number(term.value); }
    if (term.kind === "bool") { return term.value; }
    if (term.kind === "apply") { return this.#choose(term.symbol, term.sort); }
    return this.#datum(term);
  }

  #datum(term: Term): Value {
    if (term.kind === "construct") { return { variant: term.variant, fields: term.args.map((arg) => this.value(arg)) }; }
    if (term.kind === "field") { return this.#read(term); }
    if (term.kind === "is") { return variantOf(this.value(term.arg)) === term.variant; }
    if (term.kind === "equal") { return keyOf(this.value(term.left)) === keyOf(this.value(term.right)); }
    return this.#operation(term);
  }

  #operation(term: Term): Value {
    if (term.kind === "add") { return Number(this.value(term.left)) + Number(this.value(term.right)); }
    if (term.kind === "less") { return Number(this.value(term.left)) < Number(this.value(term.right)); }
    if (term.kind === "not") { return this.value(term.arg) !== true; }
    if (term.kind === "or") { return term.args.some((arg) => this.value(arg) === true); }
    throw new Error(`the facts drawn here have no ${term.kind}`);
  }

  // Reading another variant's field gives any value of its type, the same for the same value read.
  #read({ data, variant, field, arg }: Extract<Term, { kind: "field" }>): Value {
    const value = this.value(arg);
    const member = members.find((each) => each.data === data && each.variant === variant && each.field === field);
    if (member === undefined) { throw new Error(`${data}.${variant} has no field ${field}`); }
    if (typeof value === "object" && value.variant === variant) { return value.fields[member.index]; }
    return this.#choose(`${data}.${variant}.${field} of ${keyOf(value)}`, member.sort);
  }
}

export { datas, empty, Interpretation, ints, members, named, sorts, variantsOf };
export type { Member };

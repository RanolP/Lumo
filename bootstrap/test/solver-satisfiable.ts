// Random facts that are all true in an interpretation chosen as they are written. Since they have a model, none of them
// May prove false.
import { Interpretation, datas, empty, ints, members, named, sorts, variantsOf } from "./solver-interpretation.ts";
import type { Problem, Sort, Term } from "#src/lumo/solver/syntax.ts";
import type { Member } from "./solver-interpretation.ts";
import type { Random } from "./solver-random.ts";

const depths = 3;
const choices = 2;

const isEmpty = (sort: Sort): boolean => sort.kind === "data" && empty.has(sort.name);

// Few names for each sort, so that facts speak of the same terms. Only reads give a term of a type without values.
class Writer {
  readonly #random: Readonly<Random>;

  public constructor(random: Readonly<Random>) {
    this.#random = random;
  }

  #term(sort: Sort, depth: number): Term {
    const reads = members.filter((member) => named(member.sort) === named(sort));
    if (isEmpty(sort) && (depth <= 0 || this.#random.below(choices) === 0)) { return this.#shortest(sort); }
    if (depth > 0 && reads.length > 0 && this.#random.below(choices) === 0) { return this.#readOf(this.#random.pick(reads), depth); }
    if (depth > 0 && sort.kind === "data" && variantsOf(sort.name).length > 0 && this.#random.below(choices) === 0) { return this.#construction(sort.name, depth); }
    return isEmpty(sort) ? this.#shortest(sort) : this.#leaf(sort);
  }

  #leaf(sort: Sort): Term {
    if (sort.kind === "int" && this.#random.below(choices) === 0) { return { kind: "int", value: BigInt(this.#random.below(ints)) }; }
    return { kind: "apply", symbol: `${named(sort)} ${this.#random.below(choices)}`, sort, args: [] };
  }

  // The read of a term of a type with values that gives the sort, or else the read of one that does.
  #shortest(sort: Sort): Term {
    const reads = members.filter((member) => named(member.sort) === named(sort));
    const direct = reads.find(({ data }) => !empty.has(data)) ?? reads[0];
    return this.#readOf(direct, 0);
  }

  #readOf({ data, variant, field }: Member, depth: number): Term {
    return { kind: "field", data, variant, field, arg: this.#term({ kind: "data", name: data }, depth - 1) };
  }

  #construction(data: string, depth: number): Term {
    const { name, fields } = this.#random.pick(variantsOf(data));
    return { kind: "construct", data, variant: name, args: fields.map(({ sort }) => this.#term(sort, depth - 1)) };
  }

  public atom(): Term {
    const sort = this.#random.pick(sorts);
    const depth = this.#random.below(depths);
    if (sort.kind === "int" && this.#random.below(choices) === 0) {
      const sum: Term = { kind: "add", left: this.#term(sort, depth), right: this.#term(sort, depth) };
      return { kind: "less", left: sum, right: this.#term(sort, depth) };
    }
    if (sort.kind === "bool") { return this.#term(sort, depth); }
    return this.#test(sort, depth);
  }

  #test(sort: Sort, depth: number): Term {
    const left = this.#term(sort, depth);
    if (sort.kind === "data" && variantsOf(sort.name).length > 0 && this.#random.below(choices + 1) > 0) {
      return { kind: "is", data: sort.name, variant: this.#random.pick(variantsOf(sort.name)).name, arg: left };
    }
    return { kind: "equal", left, right: this.#term(sort, depth) };
  }
}

const most = { atoms: 4, facts: 7 };

// Facts true in one interpretation, and false for the goal: whatever proves it is wrong.
const satisfiable = (random: Readonly<Random>): Problem => {
  const writer = new Writer(random);
  const interpretation = new Interpretation(random);
  const truth = (term: Term): Term => interpretation.value(term) === true ? term : { kind: "not", arg: term };
  const atoms = Array.from({ length: 1 + random.below(most.atoms) }, () => writer.atom());
  const fact = (): Term => {
    const first = truth(random.pick(atoms));
    return random.below(most.atoms) === 0 ? { kind: "or", args: [writer.atom(), first] } : first;
  };
  return { datas, facts: Array.from({ length: 1 + random.below(most.facts) }, fact), goal: { kind: "bool", value: false } };
};

export { satisfiable };

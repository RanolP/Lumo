// What is known where a body is being read: the facts, each under the conditions of the branches it was met in.
import type { Binding, Contract, Invariant } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, Type } from "#src/lumo/typing/types.ts";
import type { Sort, Term } from "#src/lumo/solver/syntax.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import { Sorts } from "#src/lumo/verify/sorts.ts";
import type { Trusted } from "#src/lumo/verify/stable.ts";

interface Hull { readonly low: bigint; readonly high: bigint }
interface Fact {
  readonly path: readonly Term[];
  readonly term: Term;
  // A type's range, which a report leaves out.
  readonly range: boolean;
}
// A fn whose ensures a caller may take as a fact: each is proved before any module that calls it.
interface Promise_ { readonly signature: FunctionType; readonly contract: Contract }

interface Program {
  readonly promised: (name: string) => Promise_ | undefined;
  readonly stable: Readonly<ReadonlySet<string>>;
  readonly trusted: Trusted;
  // The where of the struct a type is, when it has one.
  readonly invariant: (type: Type) => Invariant | undefined;
  // How a loc within the module being proved is written in a message.
  readonly written: (loc: Loc) => string;
}

// One module's proofs: its sorts, the facts so far and the names of the unknown values.
class Context {
  public readonly sorts = new Sorts();
  public facts: Fact[] = [];
  // The values that may not satisfy a where.
  public readonly suspects = new WeakSet<Term>();
  // The least and greatest integer a match's value may be, where every arm gives one.
  public readonly hulls = new WeakMap<Term, Hull>();
  private readonly names = new Map<string, string>();
  private readonly counts = new Map<string, number>();
  // The symbols of the names a source gives, with where each was last assigned.
  public readonly sources = new Map<string, Loc | undefined>();
  // The symbols an error may say: what a name holds before anything assigns or hides it, and a stable fn's results.
  public readonly said = new Set<string>();
  public readonly program: Program;
  // The names the fn being proved assigns.
  public readonly assigned: Readonly<ReadonlySet<Binding>>;

  public constructor(program: Program, assigned: readonly Binding[] = []) {
    this.program = program;
    this.assigned = new Set(assigned);
  }

  // A new unknown value, printed as name.
  public unknown(name: string, sort: Sort): Term {
    const count = this.counts.get(name) ?? 0;
    this.counts.set(name, count + 1);
    const symbol = `${name}#${count}`;
    this.names.set(symbol, count === 0 ? name : `${name}${"'".repeat(count)}`);
    return { kind: "apply", symbol, sort, args: [] };
  }

  // Notes whether a source names a binding's value, and where it was last assigned.
  public record(value: Term, binding: Binding): void {
    if (value.kind !== "apply" || binding.internal === true || binding.generated === true || binding.name === "_") { return; }
    this.sources.set(value.symbol, binding.changed);
    // A name printed with primes is one of several values the source calls the same.
    // What a let mut held first is not what the name says where the error is; a parameter's first value is the caller's.
    const replaced = binding.kind !== "parameter" && this.assigned.has(binding);
    if (binding.changed === undefined && !replaced && !this.nameOf(value.symbol).endsWith("'")) { this.said.add(value.symbol); }
  }

  // A stable fn's symbol, which the source says by the fn's name.
  public named(symbol: string, name: string): void {
    this.names.set(symbol, name);
    this.said.add(symbol);
  }

  public nameOf(symbol: string): string { return this.names.get(symbol) ?? symbol; }

  // Runs a step, forgetting what it learned.
  public scoped<Result>(step: () => Result): Result {
    const known = this.facts.length;
    try {
      return step();
    } finally {
      this.facts.length = known;
    }
  }
}

export { Context };
export type { Fact, Hull, Program, Promise_ };

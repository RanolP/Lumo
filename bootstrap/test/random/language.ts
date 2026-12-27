/* oxlint-disable eslint/no-bitwise, eslint/no-magic-numbers -- a seeded generator is bit arithmetic */
// The programs the random test writes: a small Lumo, as the trees the generator makes, the printer writes and the
// Interpreter runs, and the seeded source of its choices.

type Type = "i32" | "i64" | "u8" | "Bool" | "Pair" | "E" | "R";
type Value = bigint | boolean | { readonly tag: "Pair" | "a" | "b" | "c" | "R"; readonly fields: readonly Value[] };
type Pattern =
  | { readonly kind: "bind"; readonly name: string }
  | { readonly kind: "wildcard" }
  | { readonly kind: "literal"; readonly value: bigint | boolean }
  | { readonly kind: "made"; readonly tag: "Pair" | "a" | "b" | "c" | "R"; readonly fields: readonly Pattern[] }
  | { readonly kind: "or"; readonly alternatives: readonly Pattern[] };
type Operator = "+" | "-" | "==" | "!=" | "<" | "<=" | "&&" | "||";
interface Arm { readonly pattern: Pattern; readonly guard: Expression | undefined; readonly body: Expression }
type Expression =
  | { readonly kind: "literal"; readonly value: bigint | boolean }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "binary"; readonly operator: Operator; readonly type: Type; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "not"; readonly operand: Expression }
  // Fields in the order they are written; order maps each to the declared field.
  | { readonly kind: "made"; readonly tag: "Pair" | "a" | "b" | "c" | "R"; readonly fields: readonly Expression[]; readonly order: readonly number[] }
  | { readonly kind: "project"; readonly of: Expression; readonly index: number; readonly type: "Pair" | "R" }
  | { readonly kind: "if"; readonly condition: Expression; readonly then: Expression; readonly otherwise: Expression }
  | { readonly kind: "match"; readonly subject: Expression; readonly arms: readonly Arm[] }
  // Muts name the places passed after the arguments.
  | { readonly kind: "call"; readonly callee: string; readonly arguments: readonly Expression[]; readonly muts: readonly string[] }
  | { readonly kind: "block"; readonly statements: readonly Statement[]; readonly result: Expression }
  | { readonly kind: "die" }
  | { readonly kind: "perform"; readonly operation: "get" | "other" };
type Statement =
  | { readonly kind: "let"; readonly name: string; readonly type: Type; readonly value: Expression }
  | { readonly kind: "assign"; readonly name: string; readonly field: number | undefined; readonly value: Expression }
  | { readonly kind: "when"; readonly condition: Expression; readonly statements: readonly Statement[] }
  | { readonly kind: "stop"; readonly condition: Expression }
  | { readonly kind: "require"; readonly condition: Expression }
  // The fns a with writes, over the rest of its block: two that return, or one that aborts.
  | { readonly kind: "get"; readonly get: Expression; readonly other: Expression }
  | { readonly kind: "abort"; readonly value: Expression };

interface Parameter { readonly name: string; readonly type: Type }
interface Fn { readonly name: string; readonly result: Type; readonly mutating: boolean; readonly body: Expression }

const parameters: readonly Parameter[] = [{ name: "x", type: "i32" }, { name: "y", type: "i32" }, { name: "z", type: "i64" }, { name: "b", type: "Bool" }, { name: "p", type: "Pair" }, { name: "e", type: "E" }, { name: "r", type: "R" }, { name: "k", type: "u8" }];
const places: readonly Parameter[] = [{ name: "v", type: "i32" }, { name: "q", type: "R" }];

const increment = 0x6D_2B_79_F5;
const range = 4_294_967_296;

// Mulberry32: the same choices from the same seed.
class Random {
  private state: number;
  public constructor(seed: number) { this.state = seed >>> 0; }

  public next(): number {
    this.state = (this.state + increment) >>> 0;
    let mixed = Math.imul(this.state ^ (this.state >>> 15), this.state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / range;
  }

  public below(count: number): number { return Math.floor(this.next() * count); }
  public chance(probability: number): boolean { return this.next() < probability; }
  public pick<Item>(items: readonly Item[]): Item { return items[this.below(items.length)]; }
}

export { parameters, places, Random };
export type { Arm, Expression, Fn, Operator, Parameter, Pattern, Statement, Type, Value };

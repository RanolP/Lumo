import type { Declared, Of } from "#src/lipir/types.ts";
import type { KeyedType, Type } from "#src/lipir/syntax.ts";
import { expand, operation, substitute, unfold } from "#src/lipir/types.ts";
import { integerRange, integerTag } from "#src/types/integers.ts";
import type { Cases } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";
import { taggedFloat } from "#src/types/floats.ts";
import { typeText } from "#src/lipir/type-text.ts";

// Subtyping between LIPIR types. A named type and a cell are compared by what they stand for, assuming the pair being
// Compared holds while comparing what it unfolds to, so recursive types compare in finite steps.

type Check = (right: Type) => boolean;

// A tag literal also inhabits the primitive its spelling fits: an integer type whose range holds it, a float type
// That has its value, or String.
const literalWidens = (value: string, target: Type): boolean => {
  if (target.kind === "builtin") {return target.name === "String";}
  if (target.kind === "float") {return taggedFloat(value, target.name) !== undefined;}
  const range = target.kind === "int" ? integerRange(target.name) : undefined;
  const integer = integerTag(value);
  return range !== undefined && integer !== undefined && range[0] <= integer && integer <= range[1];
};

const rename = (type: Of<"forall">, names: readonly string[]): Type => substitute(type.body, new Map(type.parameters.map((name, index) => [name, { kind: "var", name: names[index] ?? name } as const])));

const pairKey = (left: Type, right: Type): string => `${typeText(left)} <: ${typeText(right)}`;

const never: Check = () => false;

class Subtyping {
  private readonly declarations: Declared;
  private readonly assumed: ReadonlySet<string>;

  private readonly cases: Cases<Type, Check> = {
    int: (left) => (right) => right.kind === "int" && right.name === left.name,
    float: (left) => (right) => right.kind === "float" && right.name === left.name,
    builtin: (left) => (right) => right.kind === "builtin" && right.name === left.name,
    var: (left) => (right) => right.kind === "var" && right.name === left.name,
    tag: (left) => (right) => right.kind === "tag" ? right.value === left.value : literalWidens(left.value, right),
    record: (left) => (right) => right.kind === "record" && right.items.length === left.items.length && left.items.every((item, index) => this.sub(item, right.items[index])),
    // A keyed record may hold more than expected, and stands for a cap when it holds each of the cap's operations.
    keyed: (left) => (right) => {
      const expected = this.expectedEntries(right);
      return expected?.every((entry) => left.entries.some((mine) => mine.key === entry.key && this.sub(mine.type, entry.type))) === true;
    },
    cap: (left) => (right) => right.kind === "cap" && right.name === left.name && right.args.length === left.args.length && left.args.every((item, index) => this.same(item, right.args[index])),
    fn: (left) => (right) => right.kind === "fn" && (!left.aborts || right.aborts) && right.parameters.length === left.parameters.length && this.sub(right.evidence, left.evidence)
      && right.parameters.every((item, index) => this.sub(item, left.parameters[index])) && this.sub(left.result, right.result),
    forall: (left) => (right) => right.kind === "forall" && right.parameters.length === left.parameters.length && this.sub(left.body, rename(right, left.parameters)),
    boundary: (left) => (right) => right.kind === "boundary" && this.same(left.value, right.value),
    hole: (left) => (right) => right.kind === "hole" && this.same(left.value, right.value),
    token: (left) => (right) => right.kind === "token" && this.same(left.cell, right.cell),
    never: () => never,
    named: () => never,
    union: () => never,
    cell: () => never,
  };

  public constructor(declarations: Readonly<Declared>, assumed: Readonly<ReadonlySet<string>>) {
    this.declarations = declarations;
    this.assumed = assumed;
  }

  public sub(left: Type, right: Type): boolean {
    if (left.kind === "never") {return true;}
    const recursive = this.unfolded(left, right);
    if (recursive !== undefined) {return recursive;}
    if (left.kind === "union") {return left.items.every((item) => this.sub(item, right));}
    if (right.kind === "union") {return right.items.some((item) => this.sub(left, item));}
    return dispatch(left, this.cases)(right);
  }

  private same(left: Type, right: Type): boolean {
    return this.sub(left, right) && this.sub(right, left);
  }

  // The entries a keyed record must hold to stand where a type is expected: a keyed type's, or a cap's operations.
  private expectedEntries(right: Type): readonly KeyedType[] | undefined {
    if (right.kind === "keyed") {return right.entries;}
    if (right.kind !== "cap") {return undefined;}
    return this.declarations.caps.get(right.name)?.operations.map(({ key }): KeyedType => ({ key, type: operation(this.declarations, right, key) ?? { kind: "never" } }));
  }

  // Unfolds a named type on either side, or a cell on both, under the assumption that the pair holds.
  private unfolded(left: Type, right: Type): boolean | undefined {
    if (left.kind !== "named" && right.kind !== "named" && (left.kind !== "cell" || right.kind !== "cell")) {return undefined;}
    const key = pairKey(left, right);
    if (this.assumed.has(key)) {return true;}
    const next = new Subtyping(this.declarations, new Set([...this.assumed, key]));
    const [from, to] = [expand(this.declarations, left), expand(this.declarations, right)];
    // A type the target keeps for itself holds what its arguments hold, and nothing of how.
    if (from.kind === "named" || to.kind === "named") {return from.kind === "named" && to.kind === "named" && from.name === to.name && from.args.every((item, index) => next.sub(item, to.args[index]));}
    return from.kind === "cell" && to.kind === "cell" ? next.sub(unfold(from), unfold(to)) : next.sub(from, to);
  }
}

/**
 * Whether a value of one type may stand where another is expected.
 * @param {Declared} declarations The program's declarations.
 * @param {Type} left The type the value has.
 * @param {Type} right The type expected.
 * @returns {boolean} Whether left is a subtype of right.
 */
const isSubtype = (declarations: Readonly<Declared>, left: Type, right: Type): boolean => new Subtyping(declarations, new Set()).sub(left, right);

// The alternatives a value of a type may be: the items of its unions, through named types.
const alternatives = (declarations: Readonly<Declared>, type: Type): readonly Type[] => {
  const expanded = expand(declarations, type);
  return expanded.kind === "union" ? expanded.items.flatMap((item) => alternatives(declarations, item)) : [expanded];
};

const joined = (types: readonly Type[]): Type => types.length === 1 ? types[0] : { kind: "union", items: types };

/**
 * The types of a record pattern's items when it matches a value of a type: the items of every alternative of the type
 * that is a record of that length and holds the pattern's tags where the pattern has them.
 * @param {Declared} declarations The program's declarations.
 * @param {Type} type The matched value's type.
 * @param {readonly (string | undefined)[]} tags The pattern's tag at each position, or undefined where it has none.
 * @returns {readonly Type[] | undefined} The item types, or undefined when no alternative can match.
 */
const fieldTypes = (declarations: Readonly<Declared>, type: Type, tags: readonly (string | undefined)[]): readonly Type[] | undefined => {
  // A position that holds an integer accepts a case's test for one of its values.
  const accepts = (item: Type, tag: string | undefined): boolean => tag === undefined || alternatives(declarations, item).some((alternative) => alternative.kind === "tag" ? alternative.value === tag : alternative.kind === "int" && literalWidens(tag, alternative));
  const records = alternatives(declarations, type).filter((alternative): alternative is Of<"record"> => alternative.kind === "record" && alternative.items.length === tags.length && alternative.items.every((item, index) => accepts(item, tags[index])));
  return records.length === 0 ? undefined : tags.map((_tag, index) => joined(records.map(({ items }) => items[index])));
};

/**
 * The shape of a cell type: each variant it may hold, as a tag or a record of so many fields. Cells of one shape differ
 * only in what their fields hold, so a token of one may build the other when the target finds their sizes equal.
 * @param {Declared} declarations The program's declarations.
 * @param {Type} type A cell type, or a name for one.
 * @returns {string | undefined} The shape, or undefined when the type is no cell.
 */
const cellShape = (declarations: Readonly<Declared>, type: Type): string | undefined => {
  const cell = expand(declarations, type);
  if (cell.kind !== "cell") {return undefined;}
  return alternatives(declarations, unfold(cell)).map((alternative) => alternative.kind === "record" ? `(${alternative.items.length})` : alternative.kind).toSorted().join(" | ");
};

export { alternatives, cellShape, fieldTypes, isSubtype };

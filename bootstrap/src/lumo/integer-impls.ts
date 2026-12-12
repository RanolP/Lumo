import type { Module } from "#src/lumo/syntax.ts";
import { integerNamesIn } from "#src/types/integer-names.ts";
import { integerRange } from "#src/types/integers.ts";
import { parse as parseLumo } from "#src/lumo/parse.ts";
import { withIntegers } from "#src/lumo/lowering/signatures.ts";

// The compiler, not core's source, implements core's integer caps, as Rust's macros and Zig's builtin operators do: every
// Integer type the program names, u7 as u8, gets the same ordinary impls, which impl lookup finds as it finds any other.

// The program's integer set S: the default integer and every integer type a linked module names, as a type or as a
// Literal's suffix, core's own code among them, widened until the program linked over S names no other.
const integerSet = (defaultInteger: string, modules: readonly unknown[]): readonly string[] => [...new Set([defaultInteger, ...integerNamesIn(modules)])].toSorted();
/**
 * Links over the program's integer set: first the integer types the modules name, then, while the linked program names
 * Another, the wider set; the modules' own names usually cover it, so this links once.
 * @param {string} defaultInteger The type of an unsuffixed integer literal.
 * @param {readonly unknown[]} modules Every parsed module the program links, core's among them.
 * @param {(integers: readonly string[]) => Linked} link Links the program over an integer set, whose function types perform the implicit caps at those types.
 * @returns {Linked} The program linked over the set it names.
 */
const linkOverIntegers = <Linked>(defaultInteger: string, modules: readonly unknown[], link: (integers: readonly string[]) => Linked): Linked => {
  let integers = integerSet(defaultInteger, modules);
  for (;;) {
    const current = integers;
    const linked = withIntegers(current, () => link(current));
    const named = new Set([...integers, ...integerNamesIn(linked)]);
    if (named.size === integers.length) { return linked; }
    integers = [...named].toSorted();
  }
};

// The template: per type, the arithmetic, comparison and decimal-text impls; per ordered pair of distinct types, From
// Where every value of the source fits the target and TryFrom everywhere else. A pointer-sized source never widens, and
// A pointer-sized target holds 16 bits, as Rust's From impls assume.
const arithmetic = ["Add", "Sub", "Mul", "Div", "Rem"];
const perType = (type: string, has: (name: string) => boolean): readonly string[] => [
  ...has("Add") ? arithmetic.map((cap) => `impl ${type}: ${cap}[${type}] { type Output = ${type}; fn ${cap.toLowerCase()}(left: ${type}, right: ${type}): ${type} = Int${cap}.trapping_${cap.toLowerCase()}(left, right); }`) : [],
  ...has("PartialEq") ? [`impl ${type}: PartialEq { fn eq(left: ${type}, right: ${type}): Bool = is_equal(Compare.compare(left, right)); }`, `impl ${type}: PartialOrd { fn partial_cmp(left: ${type}, right: ${type}): Option[Ordering] = Option.some(Compare.compare(left, right)); }`] : [],
  ...has("ParseIntError") ? [`impl ${type} { fn to_string(self: Self): String = Decimal.itoa(self); fn parse{Raise[ParseIntError]}(text: String): Self = match Decimal.atoi(text) { Result.ok(value) => value, Result.err(error) => Raise.raise(error) }; }`] : [],
];
const sizeRange = (name: string, end: "source" | "target"): readonly [bigint, bigint] | undefined => {
  if (name !== "usize" && name !== "isize") { return integerRange(name); }
  return end === "source" ? undefined : integerRange(`${name.slice(0, 1)}16`);
};
const widens = (source: string, target: string): boolean => {
  const [from, to] = [sizeRange(source, "source"), sizeRange(target, "target")];
  return from !== undefined && to !== undefined && from[0] >= to[0] && from[1] <= to[1];
};
const perPair = ([source, target]: readonly [string, string], has: (name: string) => boolean): readonly string[] => [
  ...has("From") && widens(source, target) ? [`impl ${target}: From[${source}] { fn from(value: ${source}): ${target} = IntCast.cast(value); }`] : [],
  ...has("TryFromIntError") ? [`impl ${target}: TryFrom[${source}] { type Error = TryFromIntError; fn try_from(value: ${source}): ${target} = match IntCast.try_cast(value) { Option.some(v) => v, Option.none => Raise.raise(TryFromIntError) }; }`] : [],
];

/**
 * Core with the template's impls for every type of the integer set added. A core that lacks a cap the template
 * implements, as a test's small core may, gets none of that cap's impls.
 * @param {Module} core Core's parsed module.
 * @param {readonly string[]} integers The program's integer set.
 * @returns {Module} Core with the impls.
 */
const withIntegerImpls = (core: Readonly<Module>, integers: readonly string[]): Module => {
  const declared = new Set(core.declarations.flatMap((declaration) => "name" in declaration && typeof declaration.name === "string" ? [declaration.name] : []));
  const has = (name: string): boolean => declared.has(name);
  const pairs = integers.flatMap((source) => integers.filter((target) => target !== source).map((target) => [source, target] as const));
  const source = [...integers.flatMap((type) => perType(type, has)), ...pairs.flatMap((pair) => perPair(pair, has))].join("\n");
  return { ...core, declarations: [...core.declarations, ...parseLumo(source).declarations] };
};

export { integerSet, linkOverIntegers, withIntegerImpls };

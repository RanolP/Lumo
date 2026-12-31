import type { Declaration, Module } from "#src/lumo/syntax.ts";
import type { Queries } from "#src/query.ts";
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
// Where every value of the source fits the target and TryFrom everywhere else. Each is one impl of core's `cap` for the
// Types Source and Target, which every integer type takes the place of in turn, so it is parsed once however many there are.
interface Template { readonly cap: string; readonly text: string }
const perType: readonly Template[] = [
  ...["Add", "Sub", "Mul", "Div", "Rem"].map((cap) => ({ cap: "Add", text: `impl Source: ${cap}[Source] { type Output = Source; fn ${cap.toLowerCase()}(left: Source, right: Source): Source = Int${cap}.trapping_${cap.toLowerCase()}(left, right); }` })),
  { cap: "PartialEq", text: "impl Source: PartialEq { fn eq(left: Source, right: Source): Bool = is_equal(Compare.compare(left, right)); }" },
  { cap: "PartialEq", text: "impl Source: PartialOrd { fn partial_cmp(left: Source, right: Source): Option[Ordering] = Option.some(Compare.compare(left, right)); }" },
  { cap: "ParseIntError", text: "impl Source { fn to_string(self: Self): String = Decimal.itoa(self); fn parse{Raise[ParseIntError]}(text: String): Self = match Decimal.atoi(text) { Result.ok(value) => value, Result.err(error) => Raise.raise(error) }; }" },
];
const widening: Template = { cap: "From", text: "impl Target: From[Source] { fn from(value: Source): Target = IntCast.cast(value); }" };
const perPair: readonly Template[] = [
  widening,
  { cap: "TryFromIntError", text: "impl Target: TryFrom[Source] { type Error = TryFromIntError; fn try_from(value: Source): Target = match IntCast.try_cast(value) { Option.some(v) => v, Option.none => Raise.raise(TryFromIntError) }; }" },
];

// The value with each name `by` has replaced.
const renamed = (value: unknown, by: Readonly<Record<string, string>>): unknown => {
  if (typeof value === "string") { return Object.hasOwn(by, value) ? by[value] : value; }
  if (Array.isArray(value)) { return value.map((item: unknown) => renamed(item, by)); }
  if (typeof value !== "object" || value === null) { return value; }
  return Object.fromEntries(Object.entries(value).map(([key, item]: readonly [string, unknown]) => [key, renamed(item, by)]));
};

// What writes the impls of templates for the types that take the place of theirs. Each template's text is one declaration.
type Written = (types: Readonly<{ Source: string; Target?: string }>) => readonly Declaration[];
const writing = (templates: readonly Template[], queries: Queries | undefined): Written => {
  const { declarations } = parseLumo(templates.map(({ text }) => text).join("\n"), queries);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- renaming types leaves a declaration's shape as it was
  return (types) => declarations.map((declaration) => renamed(declaration, types) as Declaration);
};

// A pointer-sized source never widens, and a pointer-sized target holds 16 bits, as Rust's From impls assume.
const sizeRange = (name: string, end: "source" | "target"): readonly [bigint, bigint] | undefined => {
  if (name !== "usize" && name !== "isize") { return integerRange(name); }
  return end === "source" ? undefined : integerRange(`${name.slice(0, 1)}16`);
};
const widens = (source: string, target: string): boolean => {
  const [from, to] = [sizeRange(source, "source"), sizeRange(target, "target")];
  return from !== undefined && to !== undefined && from[0] >= to[0] && from[1] <= to[1];
};
/**
 * Core with the template's impls for every type of the integer set added. A core that lacks a cap the template
 * implements, as a test's small core may, gets none of that cap's impls.
 * @param {Module} core Core's parsed module.
 * @param {readonly string[]} integers The program's integer set.
 * @param {Queries | undefined} queries The handler of the parse queries; the process's memory by default.
 * @returns {Module} Core with the impls.
 */
const withIntegerImpls = (core: Readonly<Module>, integers: readonly string[], queries?: Queries): Module => {
  const declared = new Set(core.declarations.flatMap((declaration) => "name" in declaration && typeof declaration.name === "string" ? [declaration.name] : []));
  const has = (name: string): boolean => declared.has(name);
  const [ofType, ofPair, ofNarrowing] = [perType, perPair, perPair.filter((template) => template !== widening)].map((templates) => writing(templates.filter(({ cap }) => has(cap)), queries));
  const pairs = integers.flatMap((source) => integers.filter((target) => target !== source).map((target) => [source, target] as const));
  const impls = [...integers.flatMap((type) => ofType({ Source: type })), ...pairs.flatMap(([source, target]) => (widens(source, target) ? ofPair : ofNarrowing)({ Source: source, Target: target }))];
  return { ...core, declarations: [...core.declarations, ...impls] };
};

export { integerSet, linkOverIntegers, withIntegerImpls };

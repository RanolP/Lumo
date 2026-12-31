import type { Declaration, Module } from "#src/lumo/syntax.ts";
import { integerRange, isIntegerName } from "#src/types/integers.ts";
import type { Queries } from "#src/query.ts";
import type { Template } from "#src/lumo/impl-templates.ts";
import { floatImpls } from "#src/lumo/float-impls.ts";
import { isFloatName } from "#src/types/floats.ts";
import { numberNamesIn } from "#src/types/number-names.ts";
import { withNumbers } from "#src/lumo/lowering/signatures.ts";
import { writing } from "#src/lumo/impl-templates.ts";

// The compiler, not core's source, implements core's number caps, as Rust's macros and Zig's builtin operators do: every
// Number type the program names, u7 as u8, gets the same ordinary impls, which impl lookup finds as it finds any other.

// The program's number set S: the default integer and every number type a linked module names, as a type or by a literal,
// Core's own code among them, widened until the program linked over S names no other.
const numberSet = (defaultInteger: string, modules: readonly unknown[]): readonly string[] => [...new Set([defaultInteger, ...numberNamesIn(modules)])].toSorted();
/**
 * Links over the program's number set: first the number types the modules name, then, while the linked program names
 * Another, the wider set; the modules' own names usually cover it, so this links once.
 * @param {string} defaultInteger The type of an unsuffixed integer literal.
 * @param {readonly unknown[]} modules Every parsed module the program links, core's among them.
 * @param {(numbers: readonly string[]) => Linked} link Links the program over a number set, whose function types perform the implicit caps at those types.
 * @returns {Linked} The program linked over the set it names.
 */
const linkOverNumbers = <Linked>(defaultInteger: string, modules: readonly unknown[], link: (numbers: readonly string[]) => Linked): Linked => {
  let numbers = numberSet(defaultInteger, modules);
  for (;;) {
    const current = numbers;
    const linked = withNumbers(current, () => link(current));
    const named = new Set([...numbers, ...numberNamesIn(linked)]);
    if (named.size === numbers.length) { return linked; }
    numbers = [...named].toSorted();
  }
};

// A library may implement a cap for every number type, as std.test does Shown, where most programs name a few of them. A
// Program that names f32 nowhere else has no f32 value for `impl f32: Shown`, so linking leaves the impl out instead of
// Giving the program every impl of f32.

// The number type a declaration implements a cap for, if it is such an impl; a `with` may still choose a named one.
const numberSelf = (declaration: Readonly<Declaration>): string | undefined => {
  if (declaration.kind !== "implDeclaration" || declaration.name !== undefined || declaration.self?.kind !== "nameType") { return undefined; }
  const { name } = declaration.self;
  return isIntegerName(name) || isFloatName(name) ? name : undefined;
};

// What a program links: the type of an unsuffixed integer literal, every module by name, and whether a module keeps every
// Impl, as those of the root's package do, whose bodies are to be checked.
interface Linking { readonly defaultInteger: string; readonly modules: Readonly<ReadonlyMap<string, Module>>; readonly whole: (name: string) => boolean }

/**
 * The modules a program links, without the impls of its dependencies for number types nothing else names.
 * @param {Linking} linking What it links.
 * @returns {ReadonlyMap<string, Module>} The modules.
 */
const withNameableImpls = ({ defaultInteger, modules, whole }: Readonly<Linking>): ReadonlyMap<string, Module> => {
  const optional = new Map([...modules].flatMap(([name, { declarations }]: readonly [string, Module]) => whole(name) ? [] : declarations.flatMap((declaration) => {
    const self = numberSelf(declaration);
    return self === undefined ? [] : [[declaration, self] as const];
  })));
  const named = new Set([defaultInteger, ...numberNamesIn([...modules.values()].map(({ declarations }) => declarations.filter((declaration) => !optional.has(declaration))))]);
  // An impl that is kept names the types in its body.
  const kept = (declaration: Declaration): boolean => named.has(optional.get(declaration) ?? defaultInteger);
  for (let before = -1; before < named.size;) {
    before = named.size;
    for (const name of numberNamesIn([...optional.keys()].filter((declaration) => kept(declaration)))) { named.add(name); }
  }
  return new Map([...modules].map(([name, module]: readonly [string, Module]) => [name, module.declarations.every((declaration) => kept(declaration)) ? module : { ...module, declarations: module.declarations.filter((declaration) => kept(declaration)) }]));
};

// The template: per type, the arithmetic, comparison and decimal-text impls; per ordered pair of distinct types, From
// Where every value of the source fits the target and TryFrom everywhere else. Each is one impl of core's `cap` for the
// Types Source and Target, which every integer type takes the place of in turn, so it is parsed once however many there are.
const perType: readonly Template[] = [
  ...["Add", "Sub", "Mul", "Div", "Rem"].map((cap) => ({ cap: "Add", text: `impl Source: ${cap}[Source] { type Output = Source; fn ${cap.toLowerCase()}(left: Source, right: Source): Source = Int${cap}.trapping_${cap.toLowerCase()}(left, right); }` })),
  { cap: "PartialEq", text: "impl Source: PartialEq { fn eq(left: Source, right: Source): Bool = is_equal(Compare.compare(left, right)); }" },
  { cap: "PartialEq", text: "impl Source: PartialOrd { fn partial_cmp(left: Source, right: Source): Option[Ordering] = Option.some(Compare.compare(left, right)); }" },
  { cap: "ParseIntError", text: "impl Source { fn to_string(self: Self): String = Decimal.itoa(self); fn parse{Raise[ParseIntError]}(text: String): Self = match Decimal.atoi(text) { Result.ok(value) => value, Result.err(error) => Raise.raise(error) }; }" },
];
// Only a signed type has negative values; MIN traps, as 0 - MIN does.
const negation: Template = { cap: "Neg", text: "impl Source: Neg { type Output = Source; fn neg(value: Source): Source = { let zero: Source = 0; IntSub.trapping_sub(zero, value) }; }" };
const widening: Template = { cap: "From", text: "impl Target: From[Source] { fn from(value: Source): Target = IntCast.cast(value); }" };
const perPair: readonly Template[] = [
  widening,
  { cap: "TryFromIntError", text: "impl Target: TryFrom[Source] { type Error = TryFromIntError; fn try_from(value: Source): Target = match IntCast.try_cast(value) { Option.some(v) => v, Option.none => Raise.raise(TryFromIntError) }; }" },
];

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
 * Core with the impls of every type of the number set added. A core that lacks a cap a template implements, as a test's
 * Small core may, gets none of that cap's impls.
 * @param {Module} core Core's parsed module.
 * @param {readonly string[]} numbers The program's number set.
 * @param {Queries | undefined} queries The handler of the parse queries; the process's memory by default.
 * @returns {Module} Core with the impls.
 */
const withNumberImpls = (core: Readonly<Module>, numbers: readonly string[], queries?: Queries): Module => {
  const declared = new Set(core.declarations.flatMap((declaration) => "name" in declaration && typeof declaration.name === "string" ? [declaration.name] : []));
  const write = writing((cap) => declared.has(cap), queries);
  const [ofUnsigned, ofSigned, ofPair, ofNarrowing] = [perType, [...perType, negation], perPair, perPair.filter((template) => template !== widening)].map((templates) => write(templates));
  const integers = numbers.filter((name) => !isFloatName(name));
  const pairs = integers.flatMap((source) => integers.filter((target) => target !== source).map((target) => [source, target] as const));
  const impls = [...integers.flatMap((type) => (type.startsWith("i") ? ofSigned : ofUnsigned)({ Source: type })), ...pairs.flatMap(([source, target]) => (widens(source, target) ? ofPair : ofNarrowing)({ Source: source, Target: target }))];
  return { ...core, declarations: [...core.declarations, ...impls, ...floatImpls(numbers, write)] };
};

export { linkOverNumbers, numberSet, withNameableImpls, withNumberImpls };

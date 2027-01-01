import type { StringPart as LexStringPart } from "#src/lumo/lex/strings.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { NumberLiteral } from "#src/lumo/lex/numbers.ts";

export interface Node { readonly loc: Loc }
// `T: PartialEq + Hash`: each bound names a cap whose Self is T.
export interface TypeParameter extends Node { readonly name: string; readonly bounds: readonly Type[] }
// `#[builtins.implicit]`: an attribute names what it marks by a dotted path.
// `#[inline(always)]`: the names in parentheses, none where the attribute writes no parentheses.
export interface Attribute extends Node { readonly path: readonly string[]; readonly arguments: readonly string[] }
// `mut self: Self` passes a value in and back out; `let rest: String` passes one out only.
export type ParameterMode = "value" | "mut" | "let";
export interface Parameter extends Node { readonly name: string | undefined; readonly type: Type; readonly mode: ParameterMode }
export interface Signature extends Node {
  readonly typeParameters: readonly TypeParameter[];
  readonly effects: readonly Type[];
  readonly parameters: readonly Parameter[];
  readonly result: Type;
}
export type Type =
  | (Node & { readonly kind: "nameType"; readonly name: string; readonly arguments: readonly Type[] })
  | (Node & { readonly kind: "projectionType"; readonly base: Type; readonly member: string; readonly arguments: readonly Type[] })
  | (Node & { readonly kind: "unitType" })
  // `!`, written only as a result type.
  | (Node & { readonly kind: "neverType" })
  | (Node & { readonly kind: "tupleType"; readonly elements: readonly Type[] })
  | (Node & { readonly kind: "boxType"; readonly type: Type })
  | (Node & { readonly kind: "arrayType"; readonly element: Type; readonly length: NumberLiteral | undefined })
  | (Signature & { readonly kind: "functionType" });
// `priv x: i32` and `priv i64`: a priv field is seen only in the module that declares it.
export interface PositionalTypeField extends Node { readonly priv: boolean; readonly type: Type }
export interface NamedTypeField extends PositionalTypeField { readonly name: string }
export type VariantFields = Node & (
  | { readonly kind: "unitFields" }
  | { readonly kind: "positionalFields"; readonly fields: readonly PositionalTypeField[] }
  | { readonly kind: "namedFields"; readonly fields: readonly NamedTypeField[] });
// `.less = -1`, `.on = true`, `.red = "red"`: the value a field-less variant stands for outside the program.
export type DiscriminantValue = bigint | boolean | string;
export interface Variant extends Node { readonly name: string; readonly fields: VariantFields; readonly discriminant: (Node & { readonly value: DiscriminantValue }) | undefined }
// What a condition says (lumo.typ, 조건): a Bool term is true, `a === b` that both are the same value.
export type Condition = Node & (
  | { readonly kind: "holds"; readonly term: Expression }
  | { readonly kind: "same"; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "both" | "either"; readonly left: Condition; readonly right: Condition }
  | { readonly kind: "negated"; readonly operand: Condition }
  | { readonly kind: "implies"; readonly premise: Condition; readonly conclusion: Condition });
// `ensures name: cond`.
export interface Clause extends Node { readonly name: string | undefined; readonly condition: Condition }
// A fn's ensures, present only when it writes any.
export interface Contracted { readonly ensures?: readonly Clause[] }
// `{T as PartialOrd}` and `{descending[T]()}`: an impl a call in a condition names.
export type ImplReference = Node & (
  | { readonly kind: "boundImpl"; readonly self: Type; readonly capability: Type }
  | { readonly kind: "namedImpl"; readonly path: readonly string[]; readonly arguments: readonly Type[] });
export type Declaration =
  | (Node & { readonly kind: "aliasDeclaration"; readonly name: string; readonly typeParameters: readonly TypeParameter[]; readonly type: Type })
  // `#[test] fn keys_in_order{test.Test}() = …`: a fn's attributes, which only lumo test reads.
  | (Signature & Contracted & { readonly kind: "functionDeclaration"; readonly name: string; readonly body: Expression; readonly attributes?: readonly Attribute[] })
  // `where` is a struct's condition on its fields.
  | (Node & { readonly kind: "enumDeclaration"; readonly name: string; readonly typeParameters: readonly TypeParameter[]; readonly variants: readonly Variant[]; readonly where?: Condition })
  // `type Output;` in a cap declares an associated type, which each impl gives with `type Output = …;`. Its supers are
  // The caps after `:`, `cap Ord: PartialOrd`, written without their Self.
  | (Node & { readonly kind: "capDeclaration"; readonly name: string; readonly attributes: readonly Attribute[]; readonly typeParameters: readonly TypeParameter[]; readonly supers: readonly Type[]; readonly associated: readonly AssociatedType[]; readonly operations: readonly (Signature & Contracted & { readonly name: string; readonly attributes: readonly Attribute[]; readonly aborts: boolean })[] })
  | (Node & { readonly kind: "importDeclaration"; readonly path: readonly string[]; readonly alias: string | undefined })
  | ImplDeclaration
  | TypeImplDeclaration;
export interface AssociatedType extends Node { readonly name: string; readonly type: Type | undefined }
// `fn! out_of_memory(…)`: an impl's fn repeats the mark of the operation it implements.
// `#[inline] fn get(…)`: a method's attributes, which only an impl's or a type's methods may write.
export type MethodDeclaration = Signature & Contracted & { readonly name: string; readonly aborts: boolean; readonly body: Expression; readonly attributes?: readonly Attribute[] };
// `impl[T: PartialEq] Option[T]: PartialEq { … }` is the default implementation for its type; a named impl
// `impl descending[T: Ord]() = T: Ord { … }` is chosen only by its name, and `impl quiet() = Clock { … }` implements a cap
// Without Self. Only a named impl may end its header with `abort R`, the type of the value its clauses abort with.
// `impl{fs.Fs} File: io.Read` requires caps as a fn does, after its type parameters; with the bounds, they are what each fn
// Requires.
export interface ImplDeclaration extends Node {
  readonly kind: "implDeclaration";
  readonly name: string | undefined;
  readonly typeParameters: readonly TypeParameter[];
  readonly effects: readonly Type[];
  readonly self: Type | undefined;
  readonly capability: Type;
  readonly abort: Type | undefined;
  readonly associated: readonly AssociatedType[];
  readonly methods: readonly MethodDeclaration[];
  // The type whose type impl holds this named impl, `Option[T]` of `impl[T] Option[T] { impl capture[E]() = … }`; its
  // Type parameters come first among the impl's.
  readonly owner?: Type;
}
// `impl[T] Option[T] { fn map[U](self: Self, f: fn(T) -> U): Option[U] = … }` attaches functions to the type its module
// Declares; `ext impl` attaches them to a type another module declares.
export interface TypeImplDeclaration extends Node {
  readonly kind: "typeImplDeclaration";
  readonly name: undefined;
  readonly extension: boolean;
  readonly typeParameters: readonly TypeParameter[];
  readonly self: Type;
  readonly methods: readonly MethodDeclaration[];
  // The named impls it holds, each an impl declaration of the module whose owner is self.
  readonly impls: readonly ImplDeclaration[];
}
export type ComparisonOperator = "==" | "!=" | "<" | "<=" | ">" | ">=";
export type ArithmeticOperator = "+" | "-" | "*" | "/" | "%";
export interface Module extends Node { readonly kind: "module"; readonly declarations: readonly Declaration[] }
export type StringPart = Extract<LexStringPart, { readonly kind: "literal" }>
  | (Node & { readonly kind: "interpolation"; readonly text: string; readonly expression: Expression });
export interface NamedValueField extends Node { readonly name: string; readonly value: Expression }
export interface ElementsPrefix { readonly path: Expression; readonly arguments: readonly Type[] | undefined }
// `p if g => b` takes the arm only when g, a Bool, holds once p matches.
export interface MatchArm extends Node { readonly pattern: Pattern; readonly guard: Expression | undefined; readonly body: Expression }
export type Statement =
  | (Node & { readonly kind: "let"; readonly pattern: Pattern; readonly type: Type | undefined; readonly value: Expression })
  | (Node & { readonly kind: "expressionStatement"; readonly expression: Expression });
// A type argument of a call, `s.next[u8]()`; `_` leaves it to inference.
export type TypeArgument = Type | (Node & { readonly kind: "inferred" });
export type Expression =
  | NumberLiteral
  | (Node & { readonly kind: "string"; readonly prefix: string; readonly hashes: string; readonly text: string; readonly parts: readonly StringPart[] })
  | (Node & { readonly kind: "identifier"; readonly name: string })
  | (Node & { readonly kind: "unit" })
  | (Node & { readonly kind: "tuple"; readonly elements: readonly Expression[] })
  | (Node & { readonly kind: "position"; readonly receiver: Expression; readonly index: number })
  | (Node & { readonly kind: "block"; readonly statements: readonly Statement[]; readonly result: Expression | undefined })
  | (Signature & { readonly kind: "closure"; readonly body: Expression })
  | (Node & { readonly kind: "call"; readonly callee: Expression; readonly typeArguments?: readonly TypeArgument[]; readonly arguments: readonly Expression[]; readonly impls?: readonly ImplReference[] })
  | (Node & { readonly kind: "dottedAccess"; readonly receiver: Expression; readonly member: string })
  | (Node & { readonly kind: "dottedCall"; readonly receiver: Expression; readonly member: string; readonly typeArguments?: readonly TypeArgument[]; readonly arguments: readonly Expression[]; readonly impls?: readonly ImplReference[] })
  // The result, in an ensures.
  | (Node & { readonly kind: "recordConstruction"; readonly receiver: Expression; readonly member: string; readonly fields: readonly NamedValueField[] })
  // `a + b`, `a - b`, `a * b`, `a / b` and `a % b` perform trapping_add, trapping_sub, trapping_mul, trapping_div and trapping_rem.
  | (Node & { readonly kind: "add"; readonly operator: ArithmeticOperator; readonly left: Expression; readonly right: Expression })
  // `a < b` calls core's lt; each operator calls the core function Rust names it by.
  | (Node & { readonly kind: "comparison"; readonly operator: ComparisonOperator; readonly left: Expression; readonly right: Expression })
  // `Vec[i32]#{1, 2}`, `Vec#{1, 2}`, `#{1, 2}` and `#{x; n}` build through core's FromElements. The prefix is a type's path
  // And its type arguments, if written; `count` marks the repeat form, whose one element is the value repeated.
  | (Node & { readonly kind: "elements"; readonly prefix: ElementsPrefix | undefined; readonly elements: readonly Expression[]; readonly count: Expression | undefined })
  // An operation of core's cap, whatever the module names: `a[i]` is Index.index(a, i), and element literals elaborate
  // To FromElements' operations.
  | (Node & { readonly kind: "coreOperation"; readonly capability: string; readonly member: string; readonly arguments: readonly Expression[] })
  // `if c { a } else { b }`; without an else the false side is `()`.
  | (Node & { readonly kind: "if"; readonly condition: Expression; readonly consequent: Expression; readonly alternative: Expression | undefined })
  // `a && b` and `a || b` run b only when a does not decide the result.
  | (Node & { readonly kind: "logical"; readonly operator: "&&" | "||"; readonly left: Expression; readonly right: Expression })
  | (Node & { readonly kind: "not"; readonly operand: Expression })
  // `-a`, core's Neg; a `-` before a number is part of the literal.
  | (Node & { readonly kind: "negate"; readonly operand: Expression })
  | (Node & { readonly kind: "match"; readonly subject: Expression; readonly arms: readonly MatchArm[] })
  // `mut t.0`, `let rest` and `let mut rest`, written only as a call's argument.
  | (Node & { readonly kind: "modeArgument"; readonly mode: "mut" | "let"; readonly place: Expression; readonly mutable?: true })
  // `self.pos = e` writes a mut or let parameter, or a place within one.
  | (Node & { readonly kind: "assign"; readonly target: Expression; readonly value: Expression })
  // `with PartialOrd[String] = scalar_order();` meets the instance's requirements in the rest of its block, its body, by the impl.
  | (Node & { readonly kind: "with"; readonly binding: ChosenImpl; readonly body: Expression })
  // `abort v` in an impl's clause ends the with that chose the impl with v.
  | (Node & { readonly kind: "abort"; readonly value: Expression });
// `PartialOrd[i64] = util.descending()`: an instance and the path of the named impl chosen for it. `AllocError { fn! … }`
// Implements the instance in place; its abort type, `AllocError abort Option[T] { … }`, may be left to the with's type.
export type ChosenImpl = Node & { readonly instance: Type } & (
  | { readonly kind: "namedChoice"; readonly path: readonly string[] }
  | { readonly kind: "inlineChoice"; readonly abort: Type | undefined; readonly associated: readonly AssociatedType[]; readonly methods: readonly MethodDeclaration[] });
export interface NamedPatternField extends Node { readonly name: string; readonly pattern: Pattern }
export type Pattern =
  | (Node & { readonly kind: "tuplePattern"; readonly fields: readonly Pattern[]; readonly rest: Loc | undefined })
  // `x`, and `mut x`, a name that may be bound again.
  | (Node & { readonly kind: "variablePattern"; readonly name: string; readonly mutable?: true })
  // `A | B` matches what either alternative matches; every alternative binds the same names at the same types.
  | (Node & { readonly kind: "orPattern"; readonly alternatives: readonly Pattern[] })
  | (Node & { readonly kind: "wildcardPattern" })
  // `0`, `-1`, `255u8`: the integer it matches. An unsuffixed one takes the subject's integer type.
  | (Node & { readonly kind: "integerPattern"; readonly value: bigint; readonly suffix: string })
  | (Node & { readonly kind: "variantPattern"; readonly path: readonly string[]; readonly fields: PatternFields });
export type PatternFields = Node & (
  | { readonly kind: "unitFields" }
  | { readonly kind: "positionalFields"; readonly fields: readonly Pattern[]; readonly rest: Loc | undefined }
  | { readonly kind: "namedFields"; readonly fields: readonly NamedPatternField[]; readonly rest: Loc | undefined });

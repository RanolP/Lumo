import type { Body, CValue } from "#src/target/c-values.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import type { Expr, LipirFunction, Type } from "#src/lipir/syntax.ts";
import type { CProgram } from "#src/target/c-program.ts";

// How the parts of the C backend that emit one function's code reach each other.

// A variable: its C expression, its LIPIR type, and whether the function borrows it instead of owning it.
interface Variable { readonly value: CValue; readonly borrowed: boolean }
// An expression's value and whether the code owns it or only borrows it.
interface Emitted { readonly value: CValue; readonly owned: boolean }

// What a function's statements ask of the code that emits its expressions.
interface Expressions {
  readonly convert: (value: Readonly<CValue>, type: Type) => CValue;
  readonly expr: (expr: Expr, expected?: Type) => Emitted;
  readonly tail: (expr: Extract<Expr, { readonly kind: "call" | "callRef" }>) => CValue | undefined;
}

// What the code that emits a function's expressions reads of the function and asks of it.
interface Statements extends Body {
  readonly program: Readonly<CProgram>;
  readonly item: Readonly<LipirFunction>;
  readonly shape: Readonly<CSignature>;
  readonly catches: readonly string[];
  readonly tokenLayouts: Readonly<ReadonlyMap<string, string | undefined>>;
  readonly cellTags: Readonly<ReadonlyMap<string, string>>;
  readonly slotAliases: Readonly<ReadonlyMap<string, string>>;
  readonly frameMemory: (length: string) => string;
  readonly frameCap: (struct: string) => string;
  readonly lookup: (name: string) => Variable;
  readonly typeOf: (expr: Expr) => Type;
  readonly take: (expr: Expr, type: Type, stored: boolean) => CValue;
  readonly dropOwed: (owed: readonly string[]) => void;
  readonly exit: () => void;
  readonly propagate: (boundary: string) => void;
}

// What the parts that emit expressions share: the function they are in, and the emitter of nested expressions.
interface Emitting {
  readonly owner: Readonly<Statements>;
  readonly expr: (expr: Expr, expected?: Type) => Emitted;
  // A function value in the form `target` gives.
  readonly closure: (expr: Extract<Expr, { readonly kind: "closure" }>, target: CType) => CValue;
}

export type { Emitted, Emitting, Expressions, Statements, Variable };

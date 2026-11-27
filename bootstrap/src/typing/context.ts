import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { CapabilityInstance, CapabilityReference, Loc, Parameter, Type } from "#src/syntax.ts";

export interface JoinInfo {
  readonly parameters: readonly Parameter[];
  readonly result?: Type;
}

export interface CheckContext {
  readonly aliases: Aliases;
  readonly values: Readonly<ReadonlyMap<string, Type>>;
  // The thunk type of each global function, by identity, so a shadowing local is told apart from the global.
  readonly globals: Readonly<ReadonlyMap<string, Type>>;
  readonly types: Readonly<ReadonlySet<string>>;
  // The type variables that have no runtime form: a function expression's own, which monomorphisation does not copy per instantiation. A cap type argument cannot mention them; a declared function's can.
  readonly erased: Readonly<ReadonlySet<string>>;
  readonly joins: Readonly<ReadonlyMap<string, JoinInfo>>;
  readonly aborts: readonly Type[];
  readonly allowFunctionAbort: boolean;
  // The unnamed caps in the effect set, by identity (capabilityKey).
  readonly effects: Readonly<ReadonlyMap<string, CapabilityReference>>;
  readonly effectRows: Readonly<ReadonlySet<string>>;
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInstance>>;
  // Capabilities a `with` handles between here and the nearest function or thunk, by identity; using one does not add to a thunk's inferred effects.
  readonly handledEffects: Readonly<ReadonlySet<string>>;
}

export interface Environment {
  readonly aliases: Aliases;
  readonly functions: Readonly<ReadonlyMap<string, Type>>;
  readonly capabilities: Capabilities;
  readonly lmir: boolean;
}

// The type of a computation that never returns, `return !`.
export const neverReturn = (loc: Loc): Type => ({ kind: "return", value: { kind: "name", name: "!", args: [], loc }, loc });

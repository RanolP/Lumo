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
  // The parameters declared with a computation type: only these are called as f(x); a thunk is used through force.
  readonly computations: Readonly<ReadonlySet<string>>;
  readonly types: Readonly<ReadonlySet<string>>;
  // The type variables that have no runtime form: a function expression's own, which monomorphisation does not copy per instantiation. A cap type argument cannot mention them; a declared function's can.
  readonly erased: Readonly<ReadonlySet<string>>;
  readonly joins: Readonly<ReadonlyMap<string, JoinInfo>>;
  readonly aborts: readonly Type[];
  // The scope id of each handler clause in aborts: a thunk that aborts is jailed in the clause it aborts to.
  readonly clauses: readonly string[];
  readonly allowFunctionAbort: boolean;
  // Set inside the clause of an operation whose effect set lacks Abort: the operation, as written, that an abort there is reported against.
  readonly abortForbidden: string | undefined;
  // The unnamed caps in the effect set, by identity (capabilityKey).
  readonly effects: Readonly<ReadonlyMap<string, CapabilityReference>>;
  readonly effectRows: Readonly<ReadonlySet<string>>;
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInstance>>;
  // The handler instances a with installed in this function or thunk, by the variable name that binds each; the innermost wins. Any other name is the evidence the function or thunk was called with.
  readonly evidence: Readonly<ReadonlyMap<string, string>>;
}

export interface Environment {
  readonly aliases: Aliases;
  readonly functions: Readonly<ReadonlyMap<string, Type>>;
  readonly capabilities: Capabilities;
  readonly lmir: boolean;
}

// The type of a computation that never returns, `return !`.
export const neverReturn = (loc: Loc): Type => ({ kind: "return", value: { kind: "name", name: "!", args: [], loc }, loc });

import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { CapabilityInstance, CapabilityReference, Comput, Loc, Parameter, Type } from "#src/syntax.ts";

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
  readonly captureVariables?: Readonly<ReadonlySet<string>>;
  readonly types: Readonly<ReadonlySet<string>>;
  // The type variables that have no runtime form: a function expression's own, which monomorphisation does not copy per instantiation. A cap type argument cannot mention them; a declared function's can.
  readonly erased: Readonly<ReadonlySet<string>>;
  readonly joins: Readonly<ReadonlyMap<string, JoinInfo>>;
  readonly aborts: readonly Type[];
  // The scope id of each handler clause in aborts: a thunk that aborts is local to the clause it aborts to.
  readonly clauses: readonly string[];
  readonly allowFunctionAbort: boolean;
  readonly thunkBody?: Comput;
  // A clause's boundary names what is not fn! when it is unmarked: its operation, or the clause written fn for an fn! one.
  readonly boundaries: readonly { readonly marked: boolean; readonly name: string; readonly clause: boolean; readonly unmarked?: "operation" | "clause" }[];
  readonly abortTargets: Readonly<ReadonlyMap<string, number>>;
  // The unnamed caps in the effect set, by identity (capabilityKey).
  readonly effects: Readonly<ReadonlyMap<string, CapabilityReference>>;
  // A variable a with binds also carries the captures of the handler it names: a perform through it resumes no more local than they are.
  readonly capabilities: Readonly<ReadonlyMap<string, CapabilityInstance & { readonly handlerCaptures?: readonly string[] }>>;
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

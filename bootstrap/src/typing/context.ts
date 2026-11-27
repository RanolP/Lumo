import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { Loc, Parameter, Type } from "#src/syntax.ts";

export interface JoinInfo {
  readonly parameters: readonly Parameter[];
  readonly result?: Type;
}

export interface CheckContext {
  readonly values: Readonly<ReadonlyMap<string, Type>>;
  // The thunk type of each global function, by identity, so a shadowing local is told apart from the global.
  readonly globals: Readonly<ReadonlyMap<string, Type>>;
  readonly types: Readonly<ReadonlySet<string>>;
  readonly joins: Readonly<ReadonlyMap<string, JoinInfo>>;
  readonly aborts: readonly Type[];
  readonly allowFunctionAbort: boolean;
  readonly effects: Readonly<ReadonlySet<string>>;
  readonly effectRows: Readonly<ReadonlySet<string>>;
  readonly capabilities: Readonly<ReadonlyMap<string, string>>;
  // Capabilities a `with` handles between here and the nearest function or thunk; using one does not add to a thunk's inferred effects.
  readonly handledEffects: Readonly<ReadonlySet<string>>;
}

export interface Environment {
  readonly aliases: Aliases;
  readonly functions: Readonly<ReadonlyMap<string, Type>>;
  readonly capabilities: Capabilities;
  readonly lmir: boolean;
}

export const neverType = (loc: Loc): Type => ({ kind: "name", name: "$never", args: [], loc });

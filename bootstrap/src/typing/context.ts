import type { BundleTypeEntry, CapabilityReference, Loc, Parameter, Type } from "#src/syntax.ts";
import type { Alias } from "#src/types/declarations.ts";

export interface CheckContext {
  values: ReadonlyMap<string, Type>;
  // The thunk type of each global function, by identity, so a shadowing local is told apart from the global.
  globals: ReadonlyMap<string, Type>;
  types: ReadonlySet<string>;
  joins: ReadonlyMap<string, JoinInfo>;
  aborts: readonly Type[];
  allowFunctionAbort: boolean;
  effects: ReadonlySet<string>;
  effectRows: ReadonlySet<string>;
  rowRequirements: Set<string>;
  capabilities: ReadonlyMap<string, string>;
  inferredEffects?: Map<string, CapabilityReference>;
  handledEffects?: Set<string>;
}

export interface JoinInfo {
  parameters: readonly Parameter[];
  result?: Type;
}

export const neverType = (loc: Loc): Type => ({ kind: "name", name: "$never", args: [], loc });

export interface Environment {
  readonly aliases: Map<string, Alias>;
  readonly functions: Map<string, Type>;
  readonly capabilities: Map<string, readonly BundleTypeEntry[]>;
  readonly lmir: boolean;
}

export const createEnvironment = (lmir: boolean): Environment => ({ aliases: new Map(), functions: new Map(), capabilities: new Map(), lmir });

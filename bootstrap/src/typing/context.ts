import type { Aliases, Capabilities } from "#src/types/declarations.ts";
import type { Capture, Comput, Loc, Parameter, Type, WrittenEffect } from "#src/syntax.ts";
import type { CapabilityVariables } from "#src/effects/variables.ts";
import type { EvidenceSource } from "#src/effects/evidence.ts";
import type { Globals } from "#src/linearity/usage.ts";
import { fail } from "#src/diagnostic.ts";
import { isComputation } from "#src/types/normalize.ts";
import { made } from "#src/syntax.ts";
import { nameId } from "#src/effects/variables.ts";

// Values and capability variables never share a name where both are seen, so a capture set names one or the other
// (ltir.typ, capture 집합).
interface Named { readonly name: string; readonly loc: Loc }
const requireValueNames = (capabilities: CheckContext["capabilities"], names: readonly Named[]): void => {
  for (const { name, loc } of names) {if (capabilities.has(nameId(name))) {fail(loc, `value '${name}' has the name of a capability variable in scope; a capture set could not tell them apart`);}}
};
const requireCapabilityNames = (scene: Pick<CheckContext, "globals" | "values">, names: readonly Named[]): void => {
  for (const { name, loc } of names) {
    const type = scene.values.get(name);
    if (type !== undefined && type !== scene.globals.get(name)) {fail(loc, `capability variable '${name}' has the name of a value in scope; a capture set could not tell them apart`);}
  }
};

// The names the effects bind as written: a named effect its name, an unnamed one without type arguments its cap's.
const effectNames = (effects: readonly WrittenEffect[]): readonly Named[] => effects.flatMap((effect) => {
  if (effect.name !== undefined) {return [{ name: effect.name, loc: effect.loc }];}
  return effect.args === undefined ? [{ name: effect.capability, loc: effect.loc }] : [];
});

// The names a body around them does not consume: the global functions, the computation parameters in scope, and `others`.
const nonlinearNames = ({ aliases, computations }: Pick<CheckContext, "aliases" | "computations">, { functions }: Pick<Environment, "functions">, others: readonly string[] = []): Globals => ({ names: new Set([...functions.keys(), ...computations, ...others]), computation: (type) => isComputation(aliases, type) });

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
  // The scope id of each handler clause in aborts: a thunk that aborts is local to the clause it aborts to.
  readonly clauses: readonly Capture[];
  readonly allowFunctionAbort: boolean;
  readonly thunkBody?: Comput;
  // A clause's boundary names what is not fn! when it is unmarked: its operation, or the clause written fn for an fn! one.
  readonly boundaries: readonly { readonly marked: boolean; readonly name: string; readonly clause: boolean; readonly unmarked?: "operation" | "clause" }[];
  readonly abortTargets: Readonly<ReadonlyMap<number, number>>;
  // The capability variables in scope, by number (effects/variables.ts). A variable a with binds also carries the captures of the handler it names: a perform through it resumes no more local than they are.
  readonly capabilities: CapabilityVariables;
  // The evidence of the capability variables a with binds to the instances it installs in this function or thunk, and of
  // The variables a call hands in place of requirements, by variable number (variableId); the innermost wins. Any other
  // Variable's evidence is what the function or thunk received for it.
  readonly evidence: Readonly<ReadonlyMap<number, EvidenceSource>>;
}

export interface Environment {
  readonly aliases: Aliases;
  readonly functions: Readonly<ReadonlyMap<string, Type>>;
  readonly capabilities: Capabilities;
  readonly lmir: boolean;
}

// The type of a computation that never returns, `return !`.
export const neverReturn: Type = made({ kind: "return", value: made({ kind: "name", name: "!", args: [] }) });

export { effectNames, nonlinearNames, requireCapabilityNames, requireValueNames };

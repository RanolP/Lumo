import type { CapabilityInstance, Capture, EffectReference } from "#src/syntax.ts";
import { captureKey, noAliases } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";

// A capability variable in scope and the cap instance it stands for. Every requirement binds one (ltir.typ: `{Log}` is
// `{Log: Log}`, and `Raise[String]` is named as written), so a scope has one kind of capability variable, found by its
// Key. `implicit` marks the variables the innermost function's own unnamed requirements bind: a slot a call or perform
// Leaves out is filled from one of these, while a nested function, clause or thunk reaches them only by writing them.
// A with's variable also carries the captures of the handler it names.
type CapabilityVariable = CapabilityInstance & { readonly handlerCaptures?: readonly Capture[]; readonly implicit?: boolean };

type CapabilityVariables = Readonly<ReadonlyMap<string, CapabilityVariable>>;

// A variable's key: the instance that names it, its name and, for a cap-name variable, its type arguments apart from
// Locality, as a capture set names it (captureKey). An alias is transparent, so `Raise[P[u8]]` names the variable
// `Raise[i32]` names when `P[T]` is i32.
const variableKey = (aliases: Aliases, variable: CapabilityInstance): string => captureKey(aliases, variable);

// The key of the variable an identifier names, as a with binding or a named requirement binds it.
const nameKey = (name: string): string => captureKey(noAliases, { capability: name, loc: { line: 0, column: 0 } });

// The key of the variable a requirement binds: a named one's name, an unnamed one's instance.
const requirementKey = (aliases: Aliases, effect: Readonly<EffectReference>): string => effect.name === undefined ? variableKey(aliases, effect) : nameKey(effect.name);

// The variable a requirement binds: a named one its name, an unnamed one its instance, which a left-out slot fills from.
const requirementVariable = (aliases: Aliases, effect: Readonly<EffectReference>): readonly [string, CapabilityVariable] => [requirementKey(aliases, effect), effect.name === undefined ? { ...effect, implicit: true } : effect];

// The variables a function's requirements bind; the first of two that bind one variable wins.
const requirementVariables = (aliases: Aliases, effects: readonly EffectReference[]): CapabilityVariables => new Map(effects.map((effect) => requirementVariable(aliases, effect)).toReversed());

// The variables around a nested function, clause or thunk, which it reaches only by writing them.
const outerVariables = (variables: CapabilityVariables): CapabilityVariables => new Map([...variables].map(([key, variable]: readonly [string, CapabilityVariable]): [string, CapabilityVariable] => {
  if (variable.implicit !== true) { return [key, variable]; }
  const { implicit: _implicit, ...written } = variable;
  return [key, written];
}));

// The variable that fills a slot of the effect's instance left out, if the innermost function's requirements bind one.
const implicitVariable = (aliases: Aliases, variables: CapabilityVariables, instance: CapabilityInstance): CapabilityVariable | undefined => {
  const variable = variables.get(variableKey(aliases, instance));
  return variable?.implicit === true ? variable : undefined;
};

export type { CapabilityVariable, CapabilityVariables };
export { implicitVariable, nameKey, outerVariables, requirementKey, requirementVariables, variableKey };

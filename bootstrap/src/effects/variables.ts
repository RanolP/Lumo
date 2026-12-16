import type { CapabilityInstance, Capture, EffectReference, Loc } from "#src/syntax.ts";
import { capabilityId, noAliases } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";

// A capability variable in scope and the cap instance it stands for. Every requirement binds one (ltir.typ: `{Log}` is
// `{Log: Log}`, and `Raise[String]` is named as written), so a scope has one kind of capability variable, found by its
// Number (variableId). `implicit` marks the variables the innermost function's own unnamed requirements bind: a slot a call or perform
// Leaves out is filled from one of these, while a nested function, clause or thunk reaches them only by writing them.
// A with's variable also carries the captures of the handler it names.
type CapabilityVariable = CapabilityInstance & { readonly handlerCaptures?: readonly Capture[]; readonly implicit?: boolean };

type CapabilityVariables = Readonly<ReadonlyMap<number, CapabilityVariable>>;

// A capability variable named by the name: an identifier, as a named effect's variable is.
const namedInstance = (name: string, loc: Loc): CapabilityInstance => ({ capability: name, loc });

// A variable's number: the instance that names it, its name and, for a cap-name variable, its type arguments apart from
// Locality, as a capture set names it (captureId). An alias is transparent, so `Raise[P[u8]]` names the variable
// `Raise[i32]` names when `P[T]` is i32.
const variableId = (aliases: Aliases, variable: CapabilityInstance): number => capabilityId(aliases, variable);

// A variable's number as written, no alias expanded: the stages that see no alias declarations, scope traversal, the
// Optimizer and the Lumo lowering, compare variables by it.
const writtenId = (variable: CapabilityInstance): number => capabilityId(noAliases, variable);

// The number of the variable an identifier names, as a with binding or a named requirement binds it.
const nameId = (name: string): number => writtenId(namedInstance(name, { line: 0, column: 0 }));

// The number of the variable a requirement binds: a named one's name, an unnamed one's instance.
const requirementId = (aliases: Aliases, effect: Readonly<EffectReference>): number => effect.name === undefined ? variableId(aliases, effect) : nameId(effect.name);

// The variable a requirement binds: a named one its name, an unnamed one its instance, which a left-out slot fills from.
const requirementVariable = (aliases: Aliases, effect: Readonly<EffectReference>): readonly [number, CapabilityVariable] => [requirementId(aliases, effect), effect.name === undefined ? { ...effect, implicit: true } : effect];

// The variables a function's requirements bind; the first of two that bind one variable wins.
const requirementVariables = (aliases: Aliases, effects: readonly EffectReference[]): CapabilityVariables => new Map(effects.map((effect) => requirementVariable(aliases, effect)).toReversed());

// The variables around a nested function, clause or thunk, which it reaches only by writing them.
const outerVariables = (variables: CapabilityVariables): CapabilityVariables => new Map([...variables].map(([id, variable]: readonly [number, CapabilityVariable]): [number, CapabilityVariable] => {
  if (variable.implicit !== true) { return [id, variable]; }
  const { implicit: _implicit, ...written } = variable;
  return [id, written];
}));

// The variable that fills a slot of the effect's instance left out, if the innermost function's requirements bind one.
const implicitVariable = (aliases: Aliases, variables: CapabilityVariables, instance: CapabilityInstance): CapabilityVariable | undefined => {
  const variable = variables.get(variableId(aliases, instance));
  return variable?.implicit === true ? variable : undefined;
};

export type { CapabilityVariable, CapabilityVariables };
export { implicitVariable, nameId, namedInstance, outerVariables, requirementId, requirementVariables, variableId, writtenId };

import type { CapabilityDefinition, Type } from "#src/lumo/typing/types.ts";
import type { EffectReference, Loc, Program, Type as SyntaxType } from "#src/syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";
import { threaded } from "#src/lumo/lowering/threading.ts";

type Declaration = Program["declarations"][number];
type Requirements = Readonly<ReadonlyMap<Binding, readonly EffectReference[]>>;

// The caps an operation requires besides its own, which only an implicit cap's operations have.
const operationEffects = (definition: CapabilityDefinition, effects: readonly Type[], loc: Loc): readonly EffectReference[] => effects.flatMap((effect): readonly EffectReference[] => {
  if (effect.kind !== "capability") { return fail(loc, "internal error: an operation effect is not a cap"); }
  if (effect.definition === definition) { return []; }
  const args = effect.arguments.map((argument) => lowerType(argument, loc));
  return [{ kind: "capability", loc, capability: effect.definition.global ?? effect.definition.name, ...args.length === 0 ? {} : { args } }];
});

// A method of an imported impl is known by the binding its importer elaborated, so it is found by its LTIR name.
const methodEffects = (effects: Requirements, binding: Binding): readonly EffectReference[] => {
  const own = effects.get(binding);
  if (own !== undefined) { return own; }
  for (const [candidate, required] of effects) { if (candidate.name === binding.name) { return required; } }
  return [];
};

// A cap's LTIR name, which the code that implements it outside the program also uses.
export const capabilityName = (definition: CapabilityDefinition): string => definition.global ?? definition.name;

// The cap instance an operation call performs, as the effect its callers require; its type arguments are the call's.
export const operationEffect = (binding: Binding, typeArguments: readonly Type[], loc: Loc): EffectReference => {
  if (binding.capability === undefined) { return fail(loc, "internal error: operation without a cap"); }
  const args = typeArguments.map((argument) => lowerType(argument, loc));
  return { kind: "capability", loc, capability: capabilityName(binding.capability), ...args.length === 0 ? {} : { args } };
};

// The cap instance a perform names: its cap and, when it has any, its type arguments.
export const performedInstance = (binding: Binding, typeArguments: readonly Type[], loc: Loc): { readonly capability: string; readonly args?: readonly SyntaxType[] } => {
  const { capability, args } = operationEffect(binding, typeArguments, loc);
  return args === undefined ? { capability } : { capability, args };
};

// Operations cannot abort: no Lumo handler can catch an abort from code outside the program. A trap operation returns !.
export const capabilityDeclaration = (definition: CapabilityDefinition): Declaration => ({
  kind: "capabilityDeclaration", loc: definition.loc, name: capabilityName(definition), parameters: definition.typeParameters.map((parameter) => ({ loc: parameter.loc, name: parameter.name })),
  entries: definition.operations.map((operation) => ({
    loc: operation.loc, tag: operation.name,
    type: { kind: "function", loc: operation.loc, aborts: false, effects: operationEffects(definition, operation.signature.effects, operation.loc), parameters: threaded(operation.signature).parameters.map((type) => lowerType(type, operation.loc)), result: { kind: "return", loc: operation.loc, value: operation.trap ? { kind: "name", loc: operation.loc, name: "!", args: [] } : lowerType(threaded(operation.signature).result, operation.loc) } },
  })),
});

export { methodEffects, operationEffects };

import type { CapabilityDefinition, Type } from "#src/lumo/typing/types.ts";
import type { EffectReference, Loc, Program } from "#src/syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";

type Declaration = Program["declarations"][number];

// The caps an operation requires besides its own, which only an implicit cap's operations have.
const operationEffects = (definition: CapabilityDefinition, effects: readonly Type[], loc: Loc): readonly EffectReference[] => effects.flatMap((effect): readonly EffectReference[] => {
  if (effect.kind !== "capability") { return fail(loc, "internal error: an operation effect is not a cap"); }
  return effect.definition === definition ? [] : [{ kind: "capability", loc, capability: effect.definition.global ?? effect.definition.name }];
});

// A cap's LTIR name, which the code that implements it outside the program also uses.
export const capabilityName = (definition: CapabilityDefinition): string => definition.global ?? definition.name;

// The cap an operation binding performs, as the effect its callers require.
export const operationEffect = (binding: Binding, loc: Loc): EffectReference => {
  if (binding.capability === undefined) { return fail(loc, "internal error: operation without a cap"); }
  return { kind: "capability", loc, capability: capabilityName(binding.capability) };
};

// Operations cannot abort: no Lumo handler can catch an abort from code outside the program. A trap operation returns !.
export const capabilityDeclaration = (definition: CapabilityDefinition): Declaration => ({
  kind: "capabilityDeclaration", loc: definition.loc, name: capabilityName(definition), parameters: definition.typeParameters.map((parameter) => ({ loc: parameter.loc, name: parameter.name })),
  entries: definition.operations.map((operation) => ({
    loc: operation.loc, tag: operation.name,
    type: { kind: "function", loc: operation.loc, aborts: false, effects: operationEffects(definition, operation.signature.effects, operation.loc), parameters: operation.signature.parameters.map((type) => lowerType(type, operation.loc)), result: { kind: "return", loc: operation.loc, value: operation.trap ? { kind: "name", loc: operation.loc, name: "!", args: [] } : lowerType(operation.signature.result, operation.loc) } },
  })),
});

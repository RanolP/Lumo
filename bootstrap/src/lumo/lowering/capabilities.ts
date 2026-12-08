import type { EffectReference, Loc, Program } from "#src/syntax.ts";
import type { Binding } from "#src/lumo/typing/elaborated.ts";
import type { CapabilityDefinition } from "#src/lumo/typing/types.ts";
import { fail } from "#src/diagnostic.ts";
import { lowerType } from "#src/lumo/lowering/signatures.ts";

type Declaration = Program["declarations"][number];

// A cap's LTIR name, which the code that implements it outside the program also uses.
export const capabilityName = (definition: CapabilityDefinition): string => definition.global ?? definition.name;

// The cap an operation binding performs, as the effect its callers require.
export const operationEffect = (binding: Binding, loc: Loc): EffectReference => {
  if (binding.capability === undefined) { return fail(loc, "internal error: operation without a cap"); }
  return { kind: "capability", loc, capability: capabilityName(binding.capability) };
};

// Operations cannot abort: no Lumo handler can catch an abort from code outside the program.
export const capabilityDeclaration = (definition: CapabilityDefinition): Declaration => ({
  kind: "capabilityDeclaration", loc: definition.loc, name: capabilityName(definition), parameters: [],
  entries: definition.operations.map((operation) => ({
    loc: operation.loc, tag: operation.name,
    type: { kind: "function", loc: operation.loc, aborts: false, effects: [], parameters: operation.signature.parameters.map((type) => lowerType(type, operation.loc)), result: { kind: "return", loc: operation.loc, value: lowerType(operation.signature.result, operation.loc) } },
  })),
});

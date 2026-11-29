import type { CEmission, CScope, CValue, TermOf } from "#src/target/c-block.ts";
import type { CSignature } from "#src/target/c-types.ts";
import type { Evidence } from "#src/effects/demand.ts";
import { handedKey } from "#src/effects/demand.ts";

export const evidenceValue = (id: string, scope: Readonly<CScope>): CValue => {
  const key = handedKey(id) ?? id;
  const value = scope.capabilities.get(id) ?? scope.capabilities.get(key);
  if (value === undefined) {throw new Error(`internal error: unbound C evidence ${id}; available ${[...scope.capabilities.keys()].join(", ")}`);}
  return value;
};
export const handout = (shape: CSignature, given: { readonly evidence: readonly Evidence[]; readonly arguments?: TermOf<"call">["capabilityArguments"] }, { scope, out }: Readonly<CEmission>): string => {
  const name = scope.program.fresh("handout");
  const entries = shape.effects.map((effect) => {
    const explicit = given.arguments?.find((argument) => argument.name === effect.name);
    const implicit = given.evidence.find((entry) => entry.key === effect.key);
    const value = explicit === undefined ? evidenceValue(implicit?.evidence ?? effect.key, scope) : scope.capabilities.get(explicit.capability) ?? evidenceValue(explicit.evidence, scope);
    return `.${effect.field} = ${value.expression}`;
  });
  out.line(`${shape.evidence} ${name} = {${entries.join(", ") || "0"}};`);
  return `&${name}`;
};
export const receivedEvidence = (shape: CSignature, scope: Readonly<CScope>): Readonly<ReadonlyMap<string, CValue>> => new Map(shape.effects.flatMap((effect) => {
  const value = { expression: `evidence->${effect.field}`, type: scope.program.types.cap(effect.capability, effect.arguments) };
  return [[effect.name, value], [effect.key, value]];
}));

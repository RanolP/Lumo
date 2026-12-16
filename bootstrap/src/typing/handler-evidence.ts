import type { CapabilityInstance, EffectReference } from "#src/syntax.ts";
import type { ClauseEvidence, TypedComput, TypedHandlerCapability } from "#src/typing/typed.ts";
import { capabilityId, sameEffect } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Environment } from "#src/typing/context.ts";
import type { FunctionType } from "#src/typing/elaboration.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { operationDemands } from "#src/effects/demand.ts";
import { requirementId } from "#src/effects/variables.ts";

// The clause being checked against its operation.
interface ClauseSite {
  readonly aliases: Aliases;
}

const requiredBeyondOperation = (clause: FunctionType, operation: FunctionType, { aliases }: ClauseSite): readonly EffectReference[] => clause.effects.filter((effect) => !operation.effects.some((candidate) => sameEffect(aliases, effect, candidate)));

// Each effect the clause takes evidence for is either one of its operation's own, which the performer hands it, or a required effect, which the with resolves; required ones get their position once the handler's required effects are known.
const clauseEvidence = (clause: TypedComput, tag: string, { instance, environment }: { readonly instance: CapabilityInstance; readonly environment: Environment }): readonly ClauseEvidence[] => {
  if (clause.kind !== "function") {throw new Error("internal error: a checked handler clause is a function");}
  const operation = operationDemands(environment.capabilities, { instance, tag });
  const named = clause.effects.filter((effect) => effect.name !== undefined);
  return [...clause.receives, ...named].map((requirement) => {
    const id = requirementId(environment.aliases, requirement);
    const own = operation.find(({ written }) => capabilityId(environment.aliases, written) === id);
    return own === undefined ? { requirement } : { requirement, operation: own.named };
  });
};

// Each block of one handler implements a different cap instance; two blocks for one slot would leave one of them unreachable.
const distinctBlocks = (blocks: readonly TypedHandlerCapability[], aliases: Aliases): readonly TypedHandlerCapability[] => {
  const ids = new Set<number>();
  for (const block of blocks) {
    const id = capabilityId(aliases, block);
    if (ids.has(id)) {fail(block.loc, `duplicate capability '${describeCapability(block)}'`);}
    ids.add(id);
  }
  return blocks;
};

// A clause's required effects take their position among the handler's, which a with resolves in order.
// Each capability is found among a handler's required effects by the variable it binds (requirementId): an unnamed one
// By its instance, a named one by its name.
const positioned = (block: TypedHandlerCapability, required: readonly EffectReference[], aliases: Aliases): TypedHandlerCapability => {
  const ids = required.map((effect) => requirementId(aliases, effect));
  return {
    ...block,
    entries: block.entries.map((entry) => ({ ...entry, clauseEvidence: entry.clauseEvidence?.map((evidence) => evidence.operation === undefined ? { ...evidence, required: ids.indexOf(requirementId(aliases, evidence.requirement)) } : evidence) })),
  };
};

export { clauseEvidence, distinctBlocks, positioned, requiredBeyondOperation };

import type { CapabilityInstance, EffectReference, Loc } from "#src/syntax.ts";
import type { ClauseEvidence, TypedComput, TypedHandlerCapability } from "#src/typing/typed.ts";
import { capabilityKey, sameEffect } from "#src/types/normalize.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Environment } from "#src/typing/context.ts";
import type { FunctionType } from "#src/typing/elaboration.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";
import { operationDemands } from "#src/effects/demand.ts";

// The clause being checked against its operation.
interface ClauseSite {
  readonly aliases: Aliases;
  readonly loc: Loc;
}

const requiredBeyondOperation = (clause: FunctionType, operation: FunctionType, { aliases, loc }: ClauseSite): readonly EffectReference[] => {
  for (const effect of operation.effects) {
    if (effect.kind === "row" && !clause.effects.some((candidate) => candidate.kind === "row" && candidate.row === effect.row)) {
      fail(loc, `handler clause must be polymorphic in effect row '..${effect.row}'`);
    }
  }
  return clause.effects.filter((effect) => !operation.effects.some((candidate) => sameEffect(aliases, effect, candidate)));
};

// Each effect the clause takes evidence for is either one of its operation's own, which the performer hands it, or a required effect, which the with resolves; required ones get their position once the handler's required effects are known.
const clauseEvidence = (clause: TypedComput, tag: string, { instance, environment }: { readonly instance: CapabilityInstance; readonly environment: Environment }): readonly ClauseEvidence[] => {
  if (clause.kind !== "function") {throw new Error("internal error: a checked handler clause is a function");}
  const operation = operationDemands(environment.capabilities, { instance, tag });
  const named = clause.effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [effect.name] : []);
  return [...clause.evidenceKeys, ...named].map((key) => {
    const own = operation.find(({ written }) => capabilityKey(environment.aliases, written) === key);
    return own === undefined ? { key } : { key, operation: capabilityKey(environment.aliases, own.named) };
  });
};

// Each block of one handler implements a different cap instance; two blocks for one slot would leave one of them unreachable.
const distinctBlocks = (blocks: readonly TypedHandlerCapability[], aliases: Aliases): readonly TypedHandlerCapability[] => {
  const keys = new Set<string>();
  for (const block of blocks) {
    const key = capabilityKey(aliases, block);
    if (keys.has(key)) {fail(block.loc, `duplicate capability '${describeCapability(block)}'`);}
    keys.add(key);
  }
  return blocks;
};

// A clause's required effects take their position among the handler's, which a with resolves in order.
const positioned = (block: TypedHandlerCapability, requiredKeys: readonly string[]): TypedHandlerCapability => ({
  ...block,
  entries: block.entries.map((entry) => ({ ...entry, clauseEvidence: entry.clauseEvidence?.map((evidence) => evidence.operation === undefined ? { ...evidence, required: requiredKeys.indexOf(evidence.key) } : evidence) })),
});

// Position of each capability, an unnamed one by its cap identity and a named one by its name, among a handler's required effects, which a with resolves in order.
const requiredKeys = (required: readonly EffectReference[], aliases: Aliases): readonly string[] => required.filter((effect) => effect.kind === "capability").map((effect) => effect.name ?? capabilityKey(aliases, effect));

export { clauseEvidence, distinctBlocks, positioned, requiredBeyondOperation, requiredKeys };

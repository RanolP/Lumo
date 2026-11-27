import type { BundleEntry, BundleTypeEntry, CapabilityInstance, EffectReference, HandlerCapability, Loc, Type } from "#src/syntax.ts";
import type { Checker, ComputRule, Elaborated, FunctionType, Site } from "#src/typing/elaboration.ts";
import type { TypedBundleEntry, TypedHandlerCapability } from "#src/typing/typed.ts";
import { capabilityKey, effectIdentity, isComputation, normalize, sameEffect } from "#src/types/normalize.ts";
import { capabilityOperations, validateType } from "#src/types/validate.ts";
import { collect, typeScope } from "#src/typing/elaboration.ts";
import { describe, describeCapability } from "#src/types/describe.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { fail } from "#src/diagnostic.ts";
import { freeNames } from "#src/scope/traverse.ts";
import { operationAssignable } from "#src/types/equivalence.ts";

// A handler part together with the effects its clauses need beyond their operations' own; the handler's type lists them.
interface WithRequired<Part> {
  readonly part: Part;
  readonly required: readonly EffectReference[];
}

// The cap instance a clause implements, as written, and where every clause of the handler is elaborated.
interface ClauseScene {
  readonly capability: string;
  readonly declared: readonly BundleTypeEntry[];
  readonly site: Site;
}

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
  return clause.effects.filter((effect) => !operation.effects.some((candidate) => sameEffect(aliases, effect, candidate)) && !(effect.kind === "capability" && effect.name !== undefined));
};

// The operation a clause implements; a clause is written as a function expression.
const clauseOperation = (entry: BundleEntry, scene: ClauseScene): BundleTypeEntry => {
  if (entry.value.kind !== "function") {fail(entry.loc, "handler entries must be function expressions");}
  const operation = scene.declared.find(({ tag }) => tag === entry.tag);
  if (operation === undefined) {fail(entry.loc, `capability '${scene.capability}' has no operation '${entry.tag}'`);}
  return operation;
};

const elaborateClause = (entry: BundleEntry, scene: ClauseScene, checker: Checker): Elaborated<WithRequired<TypedBundleEntry>> => {
  const { aliases } = checker.environment;
  const expectedOperation = clauseOperation(entry, scene);
  const value = checker.comput(entry.value, scene.site);
  const clause = normalize(aliases, value.term.type);
  const operation = normalize(aliases, expectedOperation.type);
  if (clause.kind !== "function" || operation.kind !== "function" || !operationAssignable(aliases, clause, operation)) {
    fail(entry.loc, `handler clause type mismatch: expected ${describe(expectedOperation.type)}, found ${describe(value.term.type)}`);
  }
  return { term: { part: { ...entry, value: value.term }, required: requiredBeyondOperation(clause, operation, { aliases, loc: entry.loc }) }, demand: value.demand };
};

const elaborateImplementation = (implementation: HandlerCapability, site: Site, checker: Checker): Elaborated<WithRequired<TypedHandlerCapability>> => {
  const { environment } = checker;
  const declared = capabilityOperations(typeScope(environment, site.context), implementation);
  const written = describeCapability(implementation);
  if (declared.length !== implementation.entries.length) {fail(implementation.loc, `capability '${written}' implementation is incomplete`);}
  const clauses = collect(implementation.entries.map((entry) => elaborateClause(entry, { capability: written, declared, site }, checker)));
  return {
    term: { part: { ...implementation, entries: clauses.term.map(({ part }) => part), slot: capabilityKey(environment.aliases, implementation) }, required: clauses.term.flatMap(({ required }) => required) },
    demand: clauses.demand,
  };
};

// Each block of one handler implements a different cap instance; two blocks for one slot would leave one of them unreachable.
const distinctBlocks = (blocks: readonly TypedHandlerCapability[]): readonly TypedHandlerCapability[] => {
  const slots = new Set<string>();
  for (const block of blocks) {
    if (slots.has(block.slot)) {fail(block.loc, `duplicate capability '${describeCapability(block)}'`);}
    slots.add(block.slot);
  }
  return blocks;
};

// The instance a handler type lists, without the handler block's clauses.
const implementedInstance = ({ capability, args, loc }: HandlerCapability): CapabilityInstance => ({ capability, ...(args === undefined ? {} : { args }), loc });

// A clause may abort to the handler's result; it keeps the capability variables in scope.
const elaborateHandler: ComputRule<"handler"> = (expression) => ({ context }, checker) => {
  const { environment } = checker;
  validateType(typeScope(environment, context), expression.result);
  if (isComputation(environment.aliases, expression.result)) {fail(expression.result.loc, "handler result must be a value type");}
  const site: Site = { context: { ...context, aborts: [...context.aborts, expression.result], allowFunctionAbort: true }, hint: undefined, tail: false };
  const implementations = collect(expression.capabilities.map((implementation) => elaborateImplementation(implementation, site, checker)));
  const required = new Map(implementations.term.flatMap((implementation) => implementation.required.map((effect): [string, EffectReference] => [effectIdentity(environment.aliases, effect), effect])));
  const captures = freeNames(expression).capabilities.filter((name) => context.capabilities.has(name));
  const type: Type = { kind: "handler", result: expression.result, effects: [...required.values()], capabilities: expression.capabilities.map((implementation) => implementedInstance(implementation)), captures, loc: expression.loc };
  return { term: { ...expression, capabilities: distinctBlocks(implementations.term.map(({ part }) => part)), type }, demand: implementations.demand };
};

export { elaborateHandler };

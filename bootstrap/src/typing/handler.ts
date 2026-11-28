import type { BundleEntry, BundleTypeEntry, CapabilityInstance, EffectReference, HandlerCapability, Type } from "#src/syntax.ts";
import type { Checker, ComputRule, Elaborated, Site } from "#src/typing/elaboration.ts";
import type { TypedBundleEntry, TypedHandlerCapability } from "#src/typing/typed.ts";
import { capabilityOperations, validateType } from "#src/types/validate.ts";
import { clauseEvidence, distinctBlocks, positioned, requiredBeyondOperation, requiredKeys } from "#src/typing/handler-evidence.ts";
import { collect, typeScope } from "#src/typing/elaboration.ts";
import { describe, describeCapability } from "#src/types/describe.ts";
import { effectIdentity, inCapabilityOrder, isComputation, normalize } from "#src/types/normalize.ts";
import { enterClause, handlerCaptures } from "#src/typing/clause.ts";
import { fail } from "#src/diagnostic.ts";
import { operationAssignable } from "#src/types/equivalence.ts";

// A handler part together with the effects its clauses need beyond their operations' own; the handler's type lists them.
interface WithRequired<Part> {
  readonly part: Part;
  readonly required: readonly EffectReference[];
}

// The cap instance a clause implements, as written, and where every clause of the handler is elaborated.
interface ClauseScene {
  readonly instance: CapabilityInstance;
  readonly capability: string;
  readonly declared: readonly BundleTypeEntry[];
  readonly site: Site;
}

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
  return { term: { part: { ...entry, value: value.term, clauseEvidence: clauseEvidence(value.term, entry.tag, { instance: scene.instance, environment: checker.environment }) }, required: requiredBeyondOperation(clause, operation, { aliases, loc: entry.loc }) }, demand: value.demand };
};

const elaborateImplementation = (implementation: HandlerCapability, site: Site, checker: Checker): Elaborated<WithRequired<TypedHandlerCapability>> => {
  const { environment } = checker;
  const declared = capabilityOperations(typeScope(environment, site.context), implementation);
  const written = describeCapability(implementation);
  if (declared.length !== implementation.entries.length) {fail(implementation.loc, `capability '${written}' implementation is incomplete`);}
  const clauses = collect(implementation.entries.map((entry) => elaborateClause(entry, { instance: implementation, capability: written, declared, site }, checker)));
  return {
    term: { part: { ...implementation, entries: clauses.term.map(({ part }) => part) }, required: clauses.term.flatMap(({ required }) => required) },
    demand: clauses.demand,
  };
};

// The instance a handler type lists, without the handler block's clauses.
const implementedInstance = ({ capability, args, loc }: HandlerCapability): CapabilityInstance => ({ capability, ...(args === undefined ? {} : { args }), loc });

const elaborateHandler: ComputRule<"handler"> = (written) => ({ context }, checker) => {
  const { environment } = checker;
  const expression = { ...written, capabilities: inCapabilityOrder(written.capabilities) };
  validateType(typeScope(environment, context), expression.result);
  if (isComputation(environment.aliases, expression.result)) {fail(expression.result.loc, "handler result must be a value type");}
  const site: Site = { context: enterClause(context, expression.result), hint: undefined, tail: false };
  const implementations = collect(expression.capabilities.map((implementation) => elaborateImplementation(implementation, site, checker)));
  const required = [...new Map(implementations.term.flatMap((implementation) => implementation.required.map((effect): [string, EffectReference] => [effectIdentity(environment.aliases, effect), effect]))).values()];
  const type: Type = { kind: "handler", result: expression.result, effects: required, capabilities: expression.capabilities.map((implementation) => implementedInstance(implementation)), captures: handlerCaptures(expression, context), loc: expression.loc };
  return { term: { ...expression, capabilities: distinctBlocks(implementations.term.map(({ part }) => positioned(part, requiredKeys(required, environment.aliases))), environment.aliases), type }, demand: implementations.demand };
};

export { elaborateHandler };

import type { BundleEntry, CapabilityInstance, EffectReference, HandlerCapability, OperationEntry, Type } from "#src/syntax.ts";
import type { Checker, ComputRule, Elaborated, FunctionType, Of, Site } from "#src/typing/elaboration.ts";
import type { TypedBundleEntry, TypedHandlerCapability } from "#src/typing/typed.ts";
import { abortSite, enterClause, handlerCaptures, handlerCell, handlerHeld, requireNonAborting } from "#src/typing/clause.ts";
import { abortsOf, operationAssignable } from "#src/types/equivalence.ts";
import { capabilityOperations, validateType } from "#src/types/validate.ts";
import { clauseEvidence, distinctBlocks, positioned, requiredBeyondOperation } from "#src/typing/handler-evidence.ts";
import { collect, notTail, resolvedType, typeScope } from "#src/typing/elaboration.ts";
import { describe, describeCapability } from "#src/types/describe.ts";
import { effectId, inCapabilityOrder, isComputation, normalize } from "#src/types/normalize.ts";
import { fail } from "#src/diagnostic.ts";
import { made } from "#src/syntax.ts";

// A handler part together with the effects its clauses need beyond their operations' own; the handler's type lists them.
interface WithRequired<Part> {
  readonly part: Part;
  readonly required: readonly EffectReference[];
}

// The cap instance a clause implements, as written, and where every clause of the handler is elaborated.
interface ClauseScene {
  readonly instance: CapabilityInstance;
  readonly capability: string;
  readonly declared: readonly OperationEntry[];
  readonly site: Site;
}

// The operation a clause implements; a clause is written as a function expression.
const clauseOperation = (entry: BundleEntry, scene: ClauseScene): OperationEntry => {
  if (entry.value.kind !== "function") {fail(entry.loc, "handler entries must be function expressions");}
  const operation = scene.declared.find(({ tag }) => tag === entry.tag);
  if (operation === undefined) {fail(entry.loc, `capability '${scene.capability}' has no operation '${entry.tag}'`);}
  return operation;
};

// The clause's type and the operation's, both normalized to function types, once the clause fits the operation.
const clauseTypes = (entry: BundleEntry, scene: { readonly written: Type; readonly operation: OperationEntry; readonly aliases: Checker["environment"]["aliases"] }): { readonly clause: FunctionType; readonly operation: FunctionType } => {
  const clause = normalize(scene.aliases, scene.written);
  const operation = normalize(scene.aliases, scene.operation.type);
  if (clause.kind !== "function" || operation.kind !== "function" || !operationAssignable(scene.aliases, clause, operation)) {
    fail(entry.loc, `handler clause type mismatch: expected ${describe(scene.operation.type)}, found ${describe(scene.written)}`);
  }
  return { clause, operation };
};

const elaborateClause = (entry: BundleEntry, scene: ClauseScene, checker: Checker): Elaborated<WithRequired<TypedBundleEntry>> => {
  const { aliases } = checker.environment;
  const expected = clauseOperation(entry, scene);
  const name = `${scene.capability}\`${entry.tag}\``;
  // A clause written fn for an fn! operation does not abort: the operation's fn! allows it, and the clause's type says.
  const aborts = { operation: abortsOf(aliases, expected.type), clause: entry.value.kind !== "function" || entry.value.aborts };
  const site = abortSite(scene.site, aborts, name);
  const value = checker.comput(entry.value, site);
  const { clause, operation } = clauseTypes(entry, { written: value.term.type, operation: expected, aliases });
  // The caps the operation declares are the performer's, so the clause may abort through them to the performer's with.
  const declared = operation.effects.map((effect) => effect.capability);
  requireNonAborting(clause.effects.filter((effect) => !declared.includes(effect.capability)), { aborts, name, declared, captured: handlerCaptures(entry.value, site.context), held: handlerHeld(entry.value, site.context), context: site.context, environment: checker.environment, loc: entry.loc });
  return { term: { part: { ...entry, value: value.term, clauseEvidence: clauseEvidence(value.term, entry.tag, { instance: scene.instance, environment: checker.environment }) }, required: requiredBeyondOperation(clause, operation, { aliases }) }, demand: value.demand };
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
const implementedInstance = ({ capability, args }: HandlerCapability): CapabilityInstance => ({ capability, ...(args === undefined ? {} : { args }) });

// A handler's result is a value type.
const validateResult = ({ result, resultPlace, loc }: Of<"handler">, context: Site["context"], { environment }: Checker): void => {
  const place = resultPlace ?? { loc };
  validateType(typeScope(environment, context), result, place);
  if (isComputation(environment.aliases, result)) {fail(place.loc, "handler result must be a value type");}
};

const elaborateHandler: ComputRule<"handler"> = (written) => ({ context }, checker) => {
  const expression = { ...written, capabilities: inCapabilityOrder(written.capabilities) };
  validateResult(expression, context, checker);
  const { environment } = checker;
  const site: Site = { context: enterClause(context, expression.result), hint: undefined, tail: notTail };
  const implementations = collect(expression.capabilities.map((implementation) => elaborateImplementation(implementation, site, checker)));
  const required = [...new Map(implementations.term.flatMap((implementation) => implementation.required.map((effect): [number, EffectReference] => [effectId(environment.aliases, effect), effect]))).values()];
  const term = { ...expression, capabilities: distinctBlocks(implementations.term.map(({ part }) => positioned(part, required, environment.aliases)), environment.aliases) };
  const { captures, allocator, demand } = handlerCell(term, context, { loc: expression.loc, demand: implementations.demand });
  const type: Type = made({ kind: "handler", result: resolvedType(context, expression.result), effects: required, capabilities: expression.capabilities.map((implementation) => implementedInstance(implementation)), captures });
  return { term: { ...term, type, ...allocator === undefined ? {} : { allocator } }, demand };
};

export { elaborateHandler };

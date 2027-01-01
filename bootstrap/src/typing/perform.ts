import type { CapabilityInstance, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { ComputRule, FunctionType, Of } from "#src/typing/elaboration.ts";
import { allocators, combineDemands, demandCapability, demandEvidence, noDemand, operationDemands, requireEffects, resolve } from "#src/effects/demand.ts";
import { callCapabilities, handedVariable } from "#src/typing/call-capabilities.ts";
import { capabilityAborts, capabilityMayAbort, requireAbortPath, requireAbortingCall, requireNonAbortingArguments, resumedAt } from "#src/typing/clause.ts";
import { checkArguments, elaborateArguments } from "#src/typing/elaboration.ts";
import { instantiate, normalize } from "#src/types/normalize.ts";
import type { Performed } from "#src/typing/performed.ts";
import { fail } from "#src/diagnostic.ts";
import { performedCapability } from "#src/typing/performed.ts";
import { variableCapture } from "#src/syntax.ts";
import { withoutCaptures } from "#src/types/type-key.ts";

const operationType = (expression: Of<"perform">, performed: Performed, scene: { readonly environment: Environment; readonly context: CheckContext }): FunctionType => {
  const effect = performed.entries.find(({ tag }) => tag === expression.tag)?.type ?? fail(expression.loc, `capability '${performed.capability}' has no operation '${expression.tag}'`);
  const operation = normalize(scene.environment.aliases, instantiate(scene.environment.aliases, effect, { typeArguments: [], loc: expression.loc }));
  if (operation.kind !== "function") {fail(expression.loc, "a polymorphic effect requires explicit type arguments");}
  if (operation.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `operation '${performed.capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  if (operation.aborts) {requireAbortPath(scene.context, [variableCapture(performed.variable)], { loc: expression.loc, action: `cannot reach capability '${performed.instance.capability}', which has an aborting operation` });}
  return operation;
};

// A perform aborts through its operation when that is fn!, and through the caps the operation requires, as
// Layout.region requires AllocError, when one of them has an fn! operation.
const requireAbortPaths = (expression: Of<"perform">, performed: { readonly name: string; readonly variable: CapabilityInstance; readonly operation: FunctionType; readonly types: readonly Type[] }, { context, environment }: { readonly context: CheckContext; readonly environment: Environment }): void => {
  const { operation } = performed;
  requireNonAbortingArguments({ target: variableCapture(performed.variable), operation: performed.name, aborts: operation.aborts, types: performed.types, loc: expression.loc }, context, environment);
  requireAbortingCall(context, environment, { aborts: operation.effects.some((effect) => capabilityAborts(environment, effect.capability)), held: undefined, arguments: [], effects: operation.effects, variable: (effect) => handedVariable(context, expression.capabilityArguments ?? [], effect), loc: expression.loc, action: "performs an operation that requires an aborting cap" });
};

// A capability variable stands for a capability passed in by name, so only a direct perform draws on the effect set.
const elaboratePerform: ComputRule<"perform"> = (expression) => ({ context }, checker) => {
  const performed = performedCapability(expression, context, checker.environment);
  const { capability } = performed;
  const used = performed.viaVariable ? noDemand : demandCapability(context, { kind: "capability", ...performed.instance }, { loc: expression.loc, message: `capability '${capability}' is not available` });
  const operation = operationType(expression, performed, { environment: checker.environment, context });
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: operation.parameters.map(({ type }) => type), loc: expression.loc }, checker);
  requireAbortPaths(expression, { name: `${capability}\`${expression.tag}`, variable: performed.variable, operation, types: typedArguments.term.map(({ type }) => type) }, { context, environment: checker.environment });
  const capabilities = callCapabilities({ ...expression, capabilityArguments: expression.capabilityArguments ?? [] }, operation.effects, context);
  const owed = requireEffects(capabilities.required, context, expression.loc);
  // A clause holds its arguments in its own call scope, so an argument of any locality fits.
  checkArguments(checker.environment, typedArguments.term.map((argument) => ({ ...argument, type: withoutCaptures(argument.type) })), { parameters: operation.parameters.map((parameter) => withoutCaptures(parameter.type)), loc: expression.loc });
  return {
    term: {
      ...expression,
      // A perform by a variable finds its bundle in the with body's own locals; inside a handler clause it has none, so it carries the evidence of its variable or instance like any other perform.
      evidence: resolve(context, performed.viaVariable ? performed.variable : performed.instance),
      arguments: typedArguments.term,
      operationEffects: operation.effects,
      operationEvidence: demandEvidence(capabilities.context, operationDemands(checker.environment.capabilities, { instance: performed.instance, tag: expression.tag })),
      mayAbort: operation.aborts || operation.effects.some((effect) => capabilityMayAbort(checker.environment, effect.capability)),
      type: resumedAt(checker.environment.aliases, operation.result, { held: [...performed.held, ...allocators(operation.effects)], arguments: typedArguments.term.map(({ type }) => type) }),
    },
    demand: combineDemands([used, typedArguments.demand, owed]),
  };
};

export { elaboratePerform };

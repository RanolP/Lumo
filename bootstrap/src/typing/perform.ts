import type { CapabilityInstance, OperationEntry, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { ComputRule, FunctionType, Of } from "#src/typing/elaboration.ts";
import { allocators, combineDemands, demandCapability, demandEvidence, noDemand, operationDemands, requireEffects, resolve } from "#src/effects/demand.ts";
import { callCapabilities, handedVariable } from "#src/typing/call-capabilities.ts";
import { capabilityAborts, capabilityMayAbort, requireAbortPath, requireAbortingCall, requireNonAbortingArguments, resumedAt } from "#src/typing/clause.ts";
import { capabilityKey, instantiate, normalize, withoutCaptures } from "#src/types/normalize.ts";
import { checkArguments, elaborateArguments, typeScope } from "#src/typing/elaboration.ts";
import { capabilityOperations } from "#src/types/validate.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

// The cap instance a perform names, directly or through a capability variable, with its operations at the instance's type arguments.
interface Performed {
  readonly capability: string;
  readonly instance: CapabilityInstance;
  readonly viaVariable: boolean;
  // What a perform through a capability variable resumes at besides its arguments: the captures of the handler a with bound it to, or else the variable's own scope.
  readonly held: readonly string[];
  readonly entries: readonly OperationEntry[];
}

const performedCapability = (expression: Of<"perform">, context: CheckContext, environment: Environment): Performed => {
  const name = describeCapability(expression);
  const variable = context.capabilities.get(name) ?? context.capabilities.get(expression.capability);
  // The shorthand variable `Log` of an unnamed `{Log}` is the cap by its identity: written with type arguments, or while the effect set still holds it, it is the direct perform.
  const shorthand = variable !== undefined && describeCapability(variable) === name && context.effects.has(capabilityKey(environment.aliases, variable));
  if (variable !== undefined && describeCapability(variable) !== name && expression.args !== undefined) {
    fail(expression.loc, `capability variable '${expression.capability}' already names its cap instance; perform through it without type arguments`);
  }
  const instance = shorthand ? expression : variable ?? expression;
  const entries = capabilityOperations(typeScope(environment, context), instance);
  const viaVariable = variable !== undefined && !shorthand;
  return { capability: describeCapability(instance), instance, viaVariable, held: viaVariable ? variable.handlerCaptures ?? [expression.capability] : [], entries };
};

const operationType = (expression: Of<"perform">, performed: Performed, scene: { readonly environment: Environment; readonly context: CheckContext }): FunctionType => {
  const effect = performed.entries.find(({ tag }) => tag === expression.tag)?.type ?? fail(expression.loc, `capability '${performed.capability}' has no operation '${expression.tag}'`);
  const operation = normalize(scene.environment.aliases, instantiate(scene.environment.aliases, effect, { typeArguments: [], loc: expression.loc }));
  if (operation.kind !== "function") {fail(expression.loc, "a polymorphic effect requires explicit type arguments");}
  if (operation.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `operation '${performed.capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  if (operation.aborts) {requireAbortPath(scene.context, [expression.capability], { loc: expression.loc, action: `cannot reach capability '${performed.instance.capability}', which has an aborting operation` });}
  return operation;
};

// A perform aborts through its operation when that is fn!, and through the caps the operation requires, as
// Layout.region requires AllocError, when one of them has an fn! operation.
const requireAbortPaths = (expression: Of<"perform">, performed: { readonly name: string; readonly operation: FunctionType; readonly types: readonly Type[] }, { context, environment }: { readonly context: CheckContext; readonly environment: Environment }): void => {
  const { operation } = performed;
  requireNonAbortingArguments({ target: expression.capability, operation: performed.name, aborts: operation.aborts, types: performed.types, loc: expression.loc }, context, environment);
  requireAbortingCall(context, environment, { aborts: operation.effects.some((effect) => capabilityAborts(environment, effect.capability)), held: undefined, arguments: [], effects: operation.effects, variable: (effect) => handedVariable(context, expression.capabilityArguments ?? [], effect), loc: expression.loc, action: "performs an operation that requires an aborting cap" });
};

// A capability variable stands for a capability passed in by name, so only a direct perform draws on the effect set.
const elaboratePerform: ComputRule<"perform"> = (expression) => ({ context }, checker) => {
  const performed = performedCapability(expression, context, checker.environment);
  const { capability } = performed;
  const used = performed.viaVariable ? noDemand : demandCapability(context, { kind: "capability", ...performed.instance, loc: expression.loc }, { loc: expression.loc, message: `capability '${capability}' is not available` });
  const operation = operationType(expression, performed, { environment: checker.environment, context });
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: operation.parameters, loc: expression.loc }, checker);
  requireAbortPaths(expression, { name: `${capability}\`${expression.tag}`, operation, types: typedArguments.term.map(({ type }) => type) }, { context, environment: checker.environment });
  const capabilities = callCapabilities({ ...expression, capabilityArguments: expression.capabilityArguments ?? [] }, operation.effects, context);
  const owed = requireEffects(capabilities.required, context, expression.loc);
  // A clause holds its arguments in its own call scope, so an argument of any locality fits.
  checkArguments(checker.environment, typedArguments.term.map((argument) => ({ ...argument, type: withoutCaptures(argument.type) })), { parameters: operation.parameters.map((parameter) => withoutCaptures(parameter)), loc: expression.loc });
  return {
    term: {
      ...expression,
      // A perform by a variable finds its bundle in the with body's own locals; inside a handler clause it has none, so it carries the evidence by cap key like any other perform.
      evidence: resolve(context, performed.viaVariable ? describeCapability(expression) : capabilityKey(checker.environment.aliases, performed.instance)),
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

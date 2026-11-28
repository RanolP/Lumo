import type { CapabilityInstance, OperationEntry } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { ComputRule, FunctionType, Of } from "#src/typing/elaboration.ts";
import { capabilityKey, instantiate, normalize } from "#src/types/normalize.ts";
import { checkArguments, elaborateArguments, typeScope } from "#src/typing/elaboration.ts";
import { combineDemands, demandCapability, demandEvidence, noDemand, operationDemands, requireEffects, resolve } from "#src/effects/demand.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { capabilityEffect } from "#src/effects/reference.ts";
import { capabilityOperations } from "#src/types/validate.ts";
import { describeCapability } from "#src/types/describe.ts";
import { fail } from "#src/diagnostic.ts";

// The cap instance a perform names, directly or through a capability variable, with its operations at the instance's type arguments.
interface Performed {
  readonly capability: string;
  readonly instance: CapabilityInstance;
  readonly viaVariable: boolean;
  readonly entries: readonly OperationEntry[];
}

const performedCapability = (expression: Of<"perform">, context: CheckContext, environment: Environment): Performed => {
  const variable = context.capabilities.get(expression.capability);
  // The shorthand variable `Log` of an unnamed `{Log}` is the cap by its identity: written with type arguments, or while the effect set still holds it, it is the direct perform.
  const shorthand = variable !== undefined && variable.capability === expression.capability && (expression.args !== undefined || context.effects.has(capabilityKey(environment.aliases, variable)));
  if (variable !== undefined && !shorthand && expression.args !== undefined) {
    fail(expression.loc, `capability variable '${expression.capability}' already names its cap instance; perform through it without type arguments`);
  }
  const instance = shorthand ? expression : variable ?? expression;
  const entries = capabilityOperations(typeScope(environment, context), instance);
  return { capability: describeCapability(instance), instance, viaVariable: variable !== undefined && !shorthand, entries };
};

const operationType = (expression: Of<"perform">, performed: Performed, environment: Environment): FunctionType => {
  const effect = performed.entries.find(({ tag }) => tag === expression.tag)?.type;
  if (effect === undefined) {fail(expression.loc, `capability '${performed.capability}' has no operation '${expression.tag}'`);}
  const operation = normalize(environment.aliases, instantiate(environment.aliases, effect, { typeArguments: [], loc: expression.loc }));
  if (operation.kind !== "function") {fail(expression.loc, "a polymorphic effect requires explicit type arguments");}
  if (operation.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `operation '${performed.capability}\`${expression.tag}' expects ${operation.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  return operation;
};

// A thunk that captured a capability variable of a cap with an aborting operation is an abort-using computation, and an operation without Abort hands its arguments to a clause that may not abort.
interface ArgumentScene {
  readonly expression: Of<"perform">;
  readonly performed: Performed;
  readonly arguments: readonly TypedValue[];
}

const requireNonAbortingArguments = (scene: ArgumentScene, context: CheckContext, environment: Environment): void => {
  if (scene.performed.entries.find(({ tag }) => tag === scene.expression.tag)?.aborts === true) {return;}
  const thunks = scene.arguments.map(({ type }) => normalize(environment.aliases, type)).filter((type) => type.kind === "thunk");
  const captured = thunks.flatMap((type) => type.captures);
  const enclosing = captured.find((name) => context.clauses.includes(name));
  if (enclosing !== undefined) {
    fail(scene.expression.loc, `operation '${scene.performed.capability}\`${scene.expression.tag}' lacks Abort, but its argument is a thunk that aborts to an enclosing clause (scope ${enclosing})`);
  }
  const variable = captured.find((name) => {
    const capability = context.capabilities.get(name)?.capability;
    return capability !== undefined && environment.capabilities.get(capability)?.entries.some(({ aborts }) => aborts) === true;
  });
  if (variable !== undefined) {
    fail(scene.expression.loc, `operation '${scene.performed.capability}\`${scene.expression.tag}' lacks Abort, but its argument is a thunk that captures capability variable '${variable}', whose cap has an aborting operation`);
  }
};

// A capability variable stands for a capability passed in by name, so only a direct perform draws on the effect set.
const elaboratePerform: ComputRule<"perform"> = (expression) => ({ context }, checker) => {
  const performed = performedCapability(expression, context, checker.environment);
  const { capability } = performed;
  const used = performed.viaVariable ? noDemand : demandCapability(context, { ...capabilityEffect(performed.instance), loc: expression.loc }, { loc: expression.loc, message: `capability '${capability}' is not available` });
  const operation = operationType(expression, performed, checker.environment);
  const typedArguments = elaborateArguments(expression.arguments, { context, parameters: operation.parameters, loc: expression.loc }, checker);
  requireNonAbortingArguments({ expression, performed, arguments: typedArguments.term }, context, checker.environment);
  const owed = requireEffects(operation.effects, context, expression.loc);
  checkArguments(checker.environment, typedArguments.term, { parameters: operation.parameters, loc: expression.loc });
  return {
    term: {
      ...expression,
      // A perform by a variable finds its bundle in the with body's own locals; inside a handler clause it has none, so it carries the evidence by cap key like any other perform.
      evidence: resolve(context, performed.viaVariable ? expression.capability : capabilityKey(checker.environment.aliases, performed.instance)),
      arguments: typedArguments.term,
      operationEffects: operation.effects,
      operationEvidence: demandEvidence(context, operationDemands(checker.environment.capabilities, { instance: performed.instance, tag: expression.tag })),
      mayAbort: true,
      type: operation.result,
    },
    demand: combineDemands([used, typedArguments.demand, owed]),
  };
};

export { elaboratePerform };

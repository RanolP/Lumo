import type { CapabilityInstance, Capture, OperationEntry } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import { namedInstance, variableId } from "#src/effects/variables.ts";
import type { CapabilityVariable } from "#src/effects/variables.ts";
import type { Of } from "#src/typing/elaboration.ts";
import { capabilityOperations } from "#src/types/validate.ts";
import { describeCapability } from "#src/types/describe.ts";
import { effectInstance } from "#src/effects/arguments.ts";
import { fail } from "#src/diagnostic.ts";
import { typeScope } from "#src/typing/elaboration.ts";
import { variableCapture } from "#src/syntax.ts";

// The cap instance a perform names, directly or through a capability variable, with its operations at the instance's type arguments.
interface Performed {
  readonly capability: string;
  readonly instance: CapabilityInstance;
  readonly viaVariable: boolean;
  // The variable a perform through one names, which its evidence resolves by.
  readonly variable: CapabilityInstance;
  // What a perform through a capability variable resumes at besides its arguments: the captures of the handler a with bound it to, or else the variable's own scope.
  readonly held: readonly Capture[];
  readonly entries: readonly OperationEntry[];
}

// The variable a perform names: the one its written instance names, else the one its cap's name names, which already
// Stands for its instance, so a perform through it writes no type arguments.
const performedVariable = (expression: Of<"perform">, context: CheckContext): { readonly reference: CapabilityInstance; readonly variable?: CapabilityVariable } => {
  const instance = effectInstance(expression, expression.loc);
  const named = namedInstance(expression.capability, expression.loc);
  const reference = context.capabilities.has(variableId(context.aliases, instance)) ? instance : named;
  const variable = context.capabilities.get(variableId(context.aliases, reference));
  if (variable !== undefined && reference !== instance && expression.args !== undefined) {
    fail(expression.loc, `capability variable '${expression.capability}' already names its cap instance; perform through it without type arguments`);
  }
  return { reference, ...variable === undefined ? {} : { variable } };
};

export const performedCapability = (expression: Of<"perform">, context: CheckContext, environment: Environment): Performed => {
  const { reference, variable } = performedVariable(expression, context);
  // The variable an unnamed requirement of the function binds is the cap by its identity: performing through it is the direct perform.
  const shorthand = variable?.implicit === true;
  const performed = shorthand ? expression : variable ?? expression;
  const entries = capabilityOperations(typeScope(environment, context), performed);
  const viaVariable = variable !== undefined && !shorthand;
  return { capability: describeCapability(performed), instance: performed, viaVariable, variable: reference, held: viaVariable ? variable.handlerCaptures ?? [variableCapture(reference)] : [], entries };
};

export type { Performed };

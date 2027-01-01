import type { Capture, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, Elaborated, FunctionType, Of } from "#src/typing/elaboration.ts";
import { atLocality, capabilityId, captureId, instantiate, isComputation, normalize } from "#src/types/normalize.ts";
import { capturesOf, substituteCaptures, writesNoCaptures } from "#src/types/equivalence.ts";
import { changed, made, variableCapture } from "#src/syntax.ts";
import { elaborateArguments, resolvedType } from "#src/typing/elaboration.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { effectEvidence } from "#src/effects/demand.ts";
import { withoutCaptures } from "#src/types/type-key.ts";

// A parameter that writes no captures takes an argument of any locality, and the callee names what it holds by the
// Parameter's name (ltir.typ, 매개변수); at the call it holds what the argument holds.
// A computation parameter takes a thunk the caller made, of any locality, likewise.
const atArgument = (aliases: Environment["aliases"], parameter: FunctionType["parameters"][number], call: { readonly held: readonly Capture[]; readonly replacements: Readonly<ReadonlyMap<number, readonly Capture[]>> }): Type => {
  if (isComputation(aliases, parameter.type)) {return made({ kind: "thunk", aborts: false, effects: [], computation: parameter.type, captures: call.held });}
  return writesNoCaptures(aliases, parameter.type) ? atLocality(aliases, parameter.type, call.held) : substituteCaptures(aliases, parameter.type, call.replacements);
};

// The callee's function type at the call's arguments: each parameter's name and each formal capability the call hands
// Stand, all at once, for what the argument holds and for the variable handed.
const atArguments = (declared: FunctionType, arguments_: readonly TypedValue[], scene: { readonly expression: Of<"call">; readonly environment: Environment }): FunctionType => {
  const { aliases } = scene.environment;
  const held = declared.parameters.map((_parameter, index) => capturesOf(aliases, element(arguments_, index, scene.expression.loc).type));
  const replacements = new Map<number, readonly Capture[]>([
    ...scene.expression.capabilityArguments.map((argument): [number, readonly Capture[]] => [capabilityId(aliases, argument.target), [variableCapture(argument.variable)]]),
    ...declared.parameters.flatMap(({ name }, index): [number, readonly Capture[]][] => name === undefined ? [] : [[captureId(aliases, { kind: "variable", name }), held[index] ?? []]]),
  ]);
  return changed(declared, { parameters: declared.parameters.map((parameter, index) => ({ ...parameter, type: atArgument(aliases, parameter, { held: held[index] ?? [], replacements }) })), result: substituteCaptures(aliases, declared.result, replacements) });
};

// The callee's function type at the call's type arguments, which are written in the caller's scope.
const instantiated = (expression: Of<"call">, calleeType: Type, scene: { readonly context: CheckContext; readonly environment: Environment }): FunctionType => {
  const applied = normalize(scene.environment.aliases, instantiate(scene.environment.aliases, normalize(scene.environment.aliases, calleeType), { ...expression, typeArguments: expression.typeArguments.map((argument) => resolvedType(scene.context, argument)) }));
  if (applied.kind !== "function") {fail(expression.loc, "only a function can be applied");}
  if (applied.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `function expects ${applied.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  return applied;
};

export const appliedArguments = (expression: Of<"call">, callee: Type, scene: { readonly context: CheckContext; readonly checker: Checker }): { readonly declared: FunctionType; readonly typedArguments: Elaborated<readonly TypedValue[]> } => {
  const { environment } = scene.checker;
  const applied = instantiated(expression, callee, { context: scene.context, environment });
  const typedArguments = elaborateArguments(expression.arguments, { context: scene.context, parameters: applied.parameters.map(({ type }) => withoutCaptures(type)), loc: expression.loc }, scene.checker);
  return { declared: atArguments(applied, typedArguments.term, { expression, environment }), typedArguments };
};

// The callee's effects under the callee's own names, each demanded at the call's written type arguments and resolved in the caller's scope.
export const calleeEvidence = (expression: Of<"call">, calleeType: Type, scene: { readonly context: CheckContext; readonly environment: Environment}): readonly Evidence[] => {
  const type = normalize(scene.environment.aliases, calleeType);
  const body = type.kind === "forall" ? type.body : type;
  if (body.kind !== "function") {return [];}
  const names = type.kind === "forall" ? type.parameters : [];
  const substitutions = new Map(names.map(({ name }, index): [string, Type] => [name, element(expression.typeArguments, index, expression.loc)]));
  return effectEvidence(scene.context, body.effects, substitutions);
};


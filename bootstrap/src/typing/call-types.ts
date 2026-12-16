import type { Capture, Type } from "#src/syntax.ts";
import type { CheckContext, Environment } from "#src/typing/context.ts";
import type { Checker, Elaborated, FunctionType, Of } from "#src/typing/elaboration.ts";
import { capabilityId, instantiate, normalize } from "#src/types/normalize.ts";
import { capturesOf, distinctCaptures, renameCaptures, requireAssignable } from "#src/types/equivalence.ts";
import { element, fail } from "#src/diagnostic.ts";
import { mapChildTypes, substitute, substituteEffects } from "#src/types/substitute.ts";
import type { Evidence } from "#src/effects/demand.ts";
import type { TypedValue } from "#src/typing/typed.ts";
import { effectEvidence } from "#src/effects/demand.ts";
import { elaborateArguments } from "#src/typing/elaboration.ts";
import { variableCapture } from "#src/syntax.ts";

interface Inference {
  readonly environment: Environment;
  readonly loc: Of<"call">["loc"];
  readonly inferred: Readonly<ReadonlyMap<string, { readonly kind: "captureSet"; readonly captures: readonly Capture[] }>>;
  readonly remember: (name: string, captures: readonly Capture[]) => void;
}

const determine = (name: string, found: Type, scene: Inference): void => {
  const actual = "captures" in found && found.captures !== undefined ? found.captures : capturesOf(scene.environment.aliases, found);
  const previous = scene.inferred.get(name);
  scene.remember(name, distinctCaptures(scene.environment.aliases, [...(previous?.captures ?? []), ...actual]));
};

// Two functions may list different effects, so their parameters and results are paired by position.
const inferFunction = (expected: Extract<Type, { readonly kind: "function" }>, found: Extract<Type, { readonly kind: "function" }>, visit: (parameter: Type, argument: Type) => void): void => {
  for (const [index, parameter] of expected.parameters.entries()) {
    const actual = found.parameters.at(index);
    if (actual !== undefined) {visit(parameter.type, actual.type);}
  }
  visit(expected.result, found.result);
};

const inferBundle = (expected: Extract<Type, { readonly kind: "bundle" }>, found: Extract<Type, { readonly kind: "bundle" }>, visit: (parameter: Type, argument: Type) => void): void => {
  for (const entry of expected.entries) {
    const actual = found.entries.find(({ tag }) => tag === entry.tag);
    if (actual !== undefined) {visit(entry.type, actual.type);}
  }
};

// The name a capture writes alone, without type arguments.
const soleName = (capture: Capture | undefined): string | undefined => capture?.kind === "variable" && capture.args === undefined ? capture.name : undefined;

const inferPositional = (expected: Type, found: Type, visit: (parameter: Type, argument: Type) => void): void => {
  const children: Type[] = [];
  mapChildTypes(found, (child) => {children.push(child); return child;});
  let index = 0;
  mapChildTypes(expected, (child) => {
    const actual = children.at(index);
    index += 1;
    if (actual !== undefined) {visit(child, actual);}
    return child;
  });
};

const inferChildren = (expected: Type, found: Type, visit: (parameter: Type, argument: Type) => void): void => {
  if (expected.kind === "function" && found.kind === "function") { inferFunction(expected, found, visit); return; }
  if (expected.kind === "bundle" && found.kind === "bundle") { inferBundle(expected, found, visit); return; }
  inferPositional(expected, found, visit);
};

// A computation parameter's argument is a thunk of the function it takes.
const argumentShape = (expected: Type, argument: Type, environment: Environment): Type => {
  const found = normalize(environment.aliases, argument);
  return expected.kind === "function" && found.kind === "thunk" ? normalize(environment.aliases, found.computation) : found;
};

const inferPosition = (parameter: Type, argument: Type, scene: Inference & { readonly variables: readonly string[] }): void => {
  const expected = normalize(scene.environment.aliases, parameter);
  const found = argumentShape(expected, argument, scene.environment);
  // A parameter whose capture set is one capture variable determines it.
  const captures = distinctCaptures(scene.environment.aliases, "captures" in expected ? expected.captures ?? [] : []);
  const name = captures.length === 1 ? soleName(captures[0]) : undefined;
  if (name !== undefined && scene.variables.includes(name)) {determine(name, found, scene);}
  if (expected.kind !== found.kind) {return;}
  const variables = expected.kind === "forall" ? scene.variables.filter((variable) => !expected.parameters.some((binder) => binder.name === variable)) : scene.variables;
  inferChildren(expected, found, (child, actual) => {inferPosition(child, actual, { ...scene, variables });});
};

// Capture binders remain free until the argument types determine their sets.
const explicitParameters = (type: Type, environment: Environment): Type => {
  const normal = normalize(environment.aliases, type);
  return normal.kind === "forall" ? { ...normal, parameters: normal.parameters.filter((parameter) => parameter.kindAnnotation !== "capture") } : normal;
};

const captureVariables = (callee: Type, environment: Environment): readonly string[] => {
  const normal = normalize(environment.aliases, callee);
  return normal.kind === "forall" ? normal.parameters.filter((parameter) => parameter.kindAnnotation === "capture").map(({ name }) => name) : [];
};

const substitutedParameter = (parameter: Type, argument: TypedValue, scene: Inference): Type => {
  const result = substitute(parameter, scene.inferred);
  const written = normalize(scene.environment.aliases, parameter);
  // An inferred empty set is still exact; only an originally uncaptured thunk uses the call-scope rule.
  if (written.kind === "thunk" && written.captures.length > 0) {requireAssignable(scene.environment.aliases, argument, result);}
  return result;
};

const inferCaptures = (declared: FunctionType, arguments_: readonly TypedValue[], scene: { readonly expression: Of<"call">; readonly callee: Type; readonly environment: Environment }): FunctionType => {
  const inferred = new Map<string, { readonly kind: "captureSet"; readonly captures: readonly Capture[] }>();
  const inference = { environment: scene.environment, loc: scene.expression.loc, inferred, variables: captureVariables(scene.callee, scene.environment), remember: (name: string, captures: readonly Capture[]): void => { inferred.set(name, { kind: "captureSet", captures }); } };
  for (const [index, parameter] of declared.parameters.entries()) {inferPosition(parameter.type, element(arguments_, index, scene.expression.loc).type, inference);}
  for (const name of inference.variables) {
    if (!inference.inferred.has(name)) {fail(scene.expression.loc, `cannot infer capture variable '${name}' from argument types`);}
  }
  return { ...declared, effects: substituteEffects(declared.effects, inference.inferred), parameters: declared.parameters.map((parameter, index) => ({ ...parameter, type: substitutedParameter(parameter.type, element(arguments_, index, scene.expression.loc), inference) })), result: substitute(declared.result, inference.inferred) };
};

// The callee's function type at the call's type arguments.
const appliedFunction = (expression: Of<"call">, calleeType: Type, environment: Environment): FunctionType => {
  // Rename formal capabilities before substitutions introduce captures already named in the caller's scope.
  const signature = renameCaptures(environment.aliases, explicitParameters(calleeType, environment), new Map(expression.capabilityArguments.map((argument) => [capabilityId(environment.aliases, argument.target), variableCapture(argument.variable)])));
  const applied = normalize(environment.aliases, instantiate(environment.aliases, signature, expression));
  if (applied.kind !== "function") {fail(expression.loc, "only a function can be applied");}
  if (applied.parameters.length !== expression.arguments.length) {
    fail(expression.loc, `function expects ${applied.parameters.length} argument(s), found ${expression.arguments.length}`);
  }
  return applied;
};

export const appliedArguments = (expression: Of<"call">, callee: Type, scene: { readonly context: CheckContext; readonly checker: Checker }): { readonly declared: FunctionType; readonly typedArguments: Elaborated<readonly TypedValue[]> } => {
  const applied = appliedFunction(expression, callee, scene.checker.environment);
  const typedArguments = elaborateArguments(expression.arguments, { context: scene.context, parameters: applied.parameters.map(({ type }) => type), loc: expression.loc }, scene.checker);
  return { declared: inferCaptures(applied, typedArguments.term, { expression, callee, environment: scene.checker.environment }), typedArguments };
};

// The callee's effects under the callee's own names, each demanded at the call's written type arguments and resolved in the caller's scope.
export const calleeEvidence = (expression: Of<"call">, calleeType: Type, scene: { readonly context: CheckContext; readonly environment: Environment}): readonly Evidence[] => {
  const type = normalize(scene.environment.aliases, calleeType);
  const body = type.kind === "forall" ? type.body : type;
  if (body.kind !== "function") {return [];}
  const names = type.kind === "forall" ? type.parameters.filter((parameter) => parameter.kindAnnotation !== "capture") : [];
  const substitutions = new Map(names.map(({ name }, index): [string, Type] => [name, element(expression.typeArguments, index, expression.loc)]));
  return effectEvidence(scene.context, body.effects, substitutions);
};


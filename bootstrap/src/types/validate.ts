import type { Alias, Aliases, Capabilities } from "#src/types/declarations.ts";
import type { CapabilityInstance, Capture, Cases, Loc, OperationEntry, Place, Type, WrittenEffect, WrittenInstance, WrittenTypeParameter } from "#src/syntax.ts";
import { capabilityId, captureId, expands, isComputation, normalize } from "#src/types/normalize.ts";
import { describeCapability, describeCapture } from "#src/types/describe.ts";
import { dispatch, partAt } from "#src/syntax.ts";
import { nameId, requirementId } from "#src/effects/variables.ts";
import { fail } from "#src/diagnostic.ts";
import { freeTypeVariables } from "#src/types/substitute.ts";
import { instanceOperations } from "#src/types/declarations.ts";
import { isBuiltinTypeName } from "#src/types/integers.ts";
import { isTargetType } from "#src/types/target-types.ts";
import { validateDiscriminants } from "#src/types/discriminants.ts";

// What a type may refer to where it is written.
interface TypeScope {
  readonly aliases: Aliases;
  readonly capabilities: Capabilities;
  readonly variables: Readonly<ReadonlySet<string>>;
  // The values a capture set may name: those in scope, and a function type's parameters before (ltir.typ, capture 집합).
  readonly values?: Readonly<ReadonlySet<string>>;
  // A parameter's capture set names only earlier parameters: a callee's capability variables are not the caller's.
  readonly valuesOnly?: boolean;
  // The capability variables in scope, by number (captureId).
  readonly capabilityVariables: Readonly<ReadonlySet<number>>;
  // Type variables a function or forall binds; they have no runtime form, so a cap type argument cannot mention them.
  readonly erased: Readonly<ReadonlySet<string>>;
}

// One step of validation: the scope at this type, where it is written, and the validator to recurse with.
interface Step {
  readonly scope: TypeScope;
  readonly place: Place;
  readonly visit: (scope: TypeScope, type: Type, place: Place) => void;
}

// The instances with the places the parts from the index on have.
const placed = <Instance extends CapabilityInstance>(instances: readonly Instance[], place: Place, from: number): readonly (Instance & Place)[] => instances.map((instance, index) => ({ ...instance, ...partAt(place, from + index) }));

// A value slot never holds a computation type; a computation crosses into one only under thunk.
const requireValueType = (aliases: Aliases, type: Type, { loc, message }: { readonly loc: Loc; readonly message: string }): void => {
  if (isComputation(aliases, type)) {fail(loc, `${message}; wrap a computation type in thunk`);}
};

const validateValues = (items: readonly Type[], message: string, step: Step): void => {
  for (const [index, item] of items.entries()) {
    const place = partAt(step.place, index);
    step.visit(step.scope, item, place);
    requireValueType(step.scope.aliases, item, { loc: place.loc, message });
  }
};

const requireCapturesInScope = (captures: readonly Capture[], scope: TypeScope, loc: Loc): void => {
  for (const capture of captures) {
    const name = capture.kind === "variable" && capture.args === undefined ? capture.name : undefined;
    if (name === undefined || scope.values?.has(name) !== true) {
      const written = describeCapture(capture);
      if (name !== undefined && scope.variables.has(name)) {fail(loc, `type variable '${written}' cannot appear in a capture set`);}
      if (scope.valuesOnly === true) {fail(loc, `a function parameter capture set may name only earlier parameters; found '${written}'`);}
      if (!scope.capabilityVariables.has(captureId(scope.aliases, capture))) {fail(loc, `'${written}' in capture set is neither a value nor a capability variable in scope`);}
    }
  }
};

// Inside a thunk an effect entry is a named capability parameter: a thunk takes its capabilities when it is made or by name when it is forced, never from the forcer's requirement set.
const requireNamedParameters = (effects: readonly WrittenEffect[]): void => {
  for (const effect of effects) {
    if (effect.name === undefined) {fail(effect.loc, `a thunk type needs each capability named; write '${describeCapability(effect)}' as 'name: ${describeCapability(effect)}'`);}
  }
};

// The function, handler and bundle types a thunk's computation is made of, past aliases and foralls.
const requireNamedInside = (aliases: Aliases, computation: Type, place: Place): void => {
  const type = normalize(aliases, computation);
  // An alias stands for a type written elsewhere, so what is wrong in it is at the alias's use.
  const at = type === computation ? place : { loc: place.loc };
  if (type.kind === "function" || type.kind === "handler") {requireNamedParameters(placed(type.effects, at, type.kind === "function" ? 0 : 1));}
  if (type.kind === "forall") {requireNamedInside(aliases, type.body, partAt(at, type.parameters.length));}
  if (type.kind === "bundle") {for (const [index, entry] of type.entries.entries()) {requireNamedInside(aliases, entry.type, partAt(partAt(at, index), 0));}}
};

const requireThunkParameters = (type: Extract<Type, { readonly kind: "thunk" }>, aliases: Aliases, place: Place): void => {
  if (type.effects.length > 0) {fail(place.loc, "a thunk type has no capability parameters of its own; write them on its function type, as in 'thunk {y: Yield} () -> return ()'");}
  requireNamedInside(aliases, type.computation, partAt(place, type.effects.length));
};

const validateTypeParameters = (parameters: readonly WrittenTypeParameter[]): void => {
  const names = new Set<string>();
  for (const parameter of parameters) {
    if (isBuiltinTypeName(parameter.name)) {fail(parameter.loc, `type parameter '${parameter.name}' shadows a built-in type`);}
    if (names.has(parameter.name)) {fail(parameter.loc, `duplicate type parameter '${parameter.name}'`);}
    names.add(parameter.name);
    if (parameter.kindAnnotation !== undefined && parameter.kindAnnotation !== "*") {
      fail(parameter.loc, `unsupported kind annotation '${parameter.kindAnnotation}'; v0.1-pre-bootstrap supports only '*'`);
    }
  }
};

// A cap instance's type arguments must be known types, so none may name an erased type parameter.
const requireNoErased = (instance: CapabilityInstance & { readonly loc: Loc }, erased: Readonly<ReadonlySet<string>>): void => {
  const name = (instance.args ?? []).flatMap((argument) => freeTypeVariables(argument, new Set())).find((variable) => erased.has(variable));
  if (name !== undefined) {fail(instance.loc, `capability '${describeCapability(instance)}' cannot take the type parameter '${name}'; a capability's type arguments must be known types`);}
};

const validateCapabilityInstance = (instance: WrittenInstance, step: Omit<Step, "place">): void => {
  const capability = step.scope.capabilities.get(instance.capability);
  if (capability === undefined) {fail(instance.loc, `unknown capability '${instance.capability}'`);}
  const args = instance.args ?? [];
  if (capability.parameters.length !== args.length) {
    fail(instance.loc, `capability '${instance.capability}' expects ${capability.parameters.length} type argument(s), found ${args.length}`);
  }
  validateValues(args, "capability type arguments must be value types", { ...step, place: instance });
  requireNoErased(instance, step.scope.erased);
};

// Two caps in one set are the same effect when their names and type arguments agree; a named one is told apart by its name.
const validateEffectsIn = (effects: readonly WrittenEffect[], step: Omit<Step, "place">): void => {
  const seen = new Set<number>();
  for (const effect of effects) {
    validateCapabilityInstance(effect, step);
    const id = requirementId(step.scope.aliases, effect);
    if (seen.has(id)) {fail(effect.loc, `duplicate capability '${effect.name ?? describeCapability(effect)}'`);}
    seen.add(id);
  }
};

const isBuiltinOrVariable = (name: string, scope: TypeScope): boolean => isBuiltinTypeName(name) || scope.variables.has(name);

const requireNoArguments = (type: Extract<Type, { readonly kind: "name" }>, loc: Loc): void => {
  if (type.args.length > 0) {fail(loc, `type '${type.name}' does not take arguments`);}
};

const requireAliasArity = (type: Extract<Type, { readonly kind: "name" }>, alias: Alias, loc: Loc): void => {
  if (alias.parameters.length !== type.args.length) {
    fail(loc, `type '${type.name}' expects ${alias.parameters.length} argument(s), found ${type.args.length}`);
  }
};

// The alias body was validated without this signature's type parameters; check the expansion so a cap type argument cannot reach one through the alias.
const validateErasedExpansion = (type: Extract<Type, { readonly kind: "name" }>, step: Step): void => {
  if (type.args.some((argument) => freeTypeVariables(argument, new Set()).some((name) => step.scope.erased.has(name)))) {step.visit(step.scope, normalize(step.scope.aliases, type), { loc: step.place.loc });}
};

const validateAliasArguments = (type: Extract<Type, { readonly kind: "name" }>, alias: Alias, step: Step): void => {
  requireAliasArity(type, alias, step.place.loc);
  validateValues(type.args, "type arguments must be value types", step);
  if (!expands(step.scope.aliases, type)) {fail(step.place.loc, "type alias expansion is too deep");}
  validateErasedExpansion(type, step);
};

const validateName = (type: Extract<Type, { readonly kind: "name" }>, step: Step): void => {
  if (isBuiltinOrVariable(type.name, step.scope)) {
    if (isTargetType(type.name)) { validateValues(type.args, "type arguments must be value types", step); } else { requireNoArguments(type, step.place.loc); }
    return;
  }
  const alias = step.scope.aliases.get(type.name);
  if (alias === undefined) {fail(step.place.loc, `unknown type '${type.name}'`);}
  validateAliasArguments(type, alias, step);
};

// Each parameter's type sees the parameters before it, and the result all of them.
const validateFunction = (type: Extract<Type, { readonly kind: "function" }>, { scope, place, visit }: Step): void => {
  validateEffectsIn(placed(type.effects, place, 0), { scope, visit });
  const named = type.effects.flatMap((effect) => effect.name === undefined ? [] : [nameId(effect.name)]);
  const nested = { ...scope, capabilityVariables: new Set([...scope.capabilityVariables, ...named]) };
  const before = (count: number): ReadonlySet<string> => new Set([...scope.values ?? [], ...type.parameters.slice(0, count).flatMap(({ name }) => name ?? [])]);
  for (const [index, parameter] of type.parameters.entries()) {visit({ ...nested, values: before(index), valuesOnly: true }, parameter.type, partAt(place, type.effects.length + index));}
  const result = partAt(place, type.effects.length + type.parameters.length);
  visit({ ...nested, values: before(type.parameters.length) }, type.result, result);
  if (!isComputation(scope.aliases, type.result)) {fail(result.loc, "function result must be a computation type");}
};

// A handler type lists each cap instance it handles once.
const validateHandledInstances = (instances: readonly WrittenInstance[], step: Omit<Step, "place">): void => {
  const listed = new Set<number>();
  for (const instance of instances) {
    validateCapabilityInstance(instance, step);
    const id = capabilityId(step.scope.aliases, instance);
    if (listed.has(id)) {fail(instance.loc, `duplicate capability '${describeCapability(instance)}'`);}
    listed.add(id);
  }
};

const validating: Cases<Type, (step: Step) => void> = {
  tag: () => () => {
    // A tag literal refers to nothing.
  },
  tuple: (type) => (step) => {
    validateValues(type.items, "tuple items must be value types", step);
  },
  union: (type) => (step) => {
    validateValues(type.items, "union items must be value types", step);
    validateDiscriminants(type, step.scope.aliases, step.place);
  },
  name: (type) => (step) => {
    validateName(type, step);
  },
  mu: (type) => ({ scope, place, visit }) => {
    if (isBuiltinTypeName(type.name)) {fail(place.loc, `type parameter '${type.name}' shadows a built-in type`);}
    const body = partAt(place, 0);
    visit({ ...scope, variables: new Set([...scope.variables, type.name]) }, type.body, body);
    requireValueType(scope.aliases, type.body, { loc: body.loc, message: "mu must bind a value type" });
  },
  thunk: (type) => ({ scope, place, visit }) => {
    validateEffectsIn(placed(type.effects, place, 0), { scope, visit });
    visit(scope, type.computation, partAt(place, type.effects.length));
    if (!isComputation(scope.aliases, type.computation)) {fail(place.loc, "thunk requires a computation type");}
    requireThunkParameters(type, scope.aliases, place);
    requireCapturesInScope(type.captures, scope, place.loc);
  },
  return: (type) => ({ scope, place, visit }) => {
    const value = partAt(place, 0);
    visit(scope, type.value, value);
    if (isComputation(scope.aliases, type.value)) {fail(value.loc, "return requires a value type");}
  },
  function: (type) => (step) => {
    validateFunction(type, step);
  },
  forall: (type) => ({ scope, place, visit }) => {
    validateTypeParameters(type.parameters.map((parameter, index) => ({ ...parameter, loc: partAt(place, index).loc })));
    const names = type.parameters.map(({ name }) => name);
    const body = partAt(place, type.parameters.length);
    visit({ ...scope, variables: new Set([...scope.variables, ...names]), erased: new Set([...scope.erased, ...names]) }, type.body, body);
    if (!isComputation(scope.aliases, type.body)) {fail(body.loc, "forall must quantify a computation type");}
  },
  bundle: (type) => ({ scope, place, visit }) => {
    for (const [index, entry] of type.entries.entries()) {
      const at = partAt(place, index);
      visit(scope, entry.type, partAt(at, 0));
      const normalized = normalize(scope.aliases, entry.type);
      if (normalized.kind !== "function" && normalized.kind !== "forall") {fail(at.loc, "bundle entries must have function types");}
    }
  },
  handler: (type) => ({ scope, place, visit }) => {
    const result = partAt(place, 0);
    visit(scope, type.result, result);
    if (isComputation(scope.aliases, type.result)) {fail(result.loc, "handler result must be a value type");}
    validateEffectsIn(placed(type.effects, place, 1), { scope, visit });
    validateHandledInstances(placed(type.capabilities, place, 1 + type.effects.length), { scope, visit });
    requireCapturesInScope(type.captures, scope, place.loc);
  },
};

// A value of a recursive type is a heap cell, which holds the Alloc it was built from (ltir.typ 셀 할당).
const holdsThunkOrCell = (aliases: Aliases, type: Type): boolean => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk" || normal.kind === "mu") {return true;}
  return (normal.kind === "tuple" || normal.kind === "union") && normal.items.some((item) => holdsThunkOrCell(aliases, item));
};

const validateType = (scope: TypeScope, type: Type, place: Place): void => {
  if ((type.kind === "name" || type.kind === "tag" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") && type.captures !== undefined) {
    requireCapturesInScope(type.captures, scope, place.loc);
    if (!holdsThunkOrCell(scope.aliases, type)) {fail(place.loc, "a capture set on a value type requires it to hold a thunk or a heap cell");}
  }
  dispatch(type, validating)({ scope, place, visit: validateType });
};

const validateValueType = (scope: TypeScope, type: Type, at: { readonly place: Place; readonly message: string }): void => {
  validateType(scope, type, at.place);
  requireValueType(scope.aliases, type, { loc: at.place.loc, message: at.message });
};

const validateCapabilityEntries = (scope: TypeScope, entries: readonly OperationEntry[]): void => {
  const tags = new Set<string>();
  for (const entry of entries) {
    if (tags.has(entry.tag)) {fail(entry.loc, `duplicate operation '${entry.tag}'`);}
    tags.add(entry.tag);
    validateType(scope, entry.type, entry.place ?? { loc: entry.loc });
    const type = normalize(scope.aliases, entry.type);
    if (type.kind !== "function" && type.kind !== "forall") {fail(entry.loc, "capability operations must have function types");}
  }
};

const validateEffectSet = (scope: TypeScope, effects: readonly WrittenEffect[]): void => {
  validateEffectsIn(effects, { scope, visit: validateType });
};

// A cap instance's operations, at its type arguments, once the instance is checked against its cap's declaration.
const capabilityOperations = (scope: TypeScope, instance: WrittenInstance): readonly OperationEntry[] => {
  validateCapabilityInstance(instance, { scope, visit: validateType });
  const capability = scope.capabilities.get(instance.capability);
  if (capability === undefined) {throw new Error(`internal error: capability '${instance.capability}' passed validation undeclared`);}
  return instanceOperations(capability, instance);
};

export type { TypeScope };
export { capabilityOperations, requireNoErased, validateEffectSet, validateCapabilityEntries, validateType, validateTypeParameters, validateValueType };

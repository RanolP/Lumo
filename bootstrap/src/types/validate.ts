import type { Alias, Aliases, Capabilities } from "#src/types/declarations.ts";
import type { BundleTypeEntry, CapabilityInstance, Capture, Cases, EffectReference, Loc, OperationEntry, Type, TypeParameter } from "#src/syntax.ts";
import { capabilityId, captureId, isComputation, normalize } from "#src/types/normalize.ts";
import { describeCapability, describeCapture } from "#src/types/describe.ts";
import { discriminantFits, isBuiltinTypeName, tagDiscriminant } from "#src/types/integers.ts";
import { nameId, requirementId } from "#src/effects/variables.ts";
import { dispatch } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { freeTypeVariables } from "#src/types/substitute.ts";
import { instanceOperations } from "#src/types/declarations.ts";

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

// One step of validation: the scope at this type, and the validator to recurse with.
interface Step {
  readonly scope: TypeScope;
  readonly visit: (scope: TypeScope, type: Type) => void;
}

// A value slot never holds a computation type; a computation crosses into one only under thunk.
const requireValueType = (aliases: Aliases, type: Type, message: string): void => {
  if (isComputation(aliases, type)) {fail(type.loc, `${message}; wrap a computation type in thunk`);}
};

const validateValues = (items: readonly Type[], message: string, step: Step): void => {
  for (const item of items) {
    step.visit(step.scope, item);
    requireValueType(step.scope.aliases, item, message);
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
const requireNamedParameters = (effects: readonly EffectReference[]): void => {
  for (const effect of effects) {
    if (effect.name === undefined) {fail(effect.loc, `a thunk type needs each capability named; write '${describeCapability(effect)}' as 'name: ${describeCapability(effect)}'`);}
  }
};

// The function, handler and bundle types a thunk's computation is made of, past aliases and foralls.
const requireNamedInside = (aliases: Aliases, computation: Type): void => {
  const type = normalize(aliases, computation);
  if (type.kind === "function" || type.kind === "handler") {requireNamedParameters(type.effects);}
  if (type.kind === "forall") {requireNamedInside(aliases, type.body);}
  if (type.kind === "bundle") {for (const entry of type.entries) {requireNamedInside(aliases, entry.type);}}
};

const requireThunkParameters = (type: Extract<Type, { readonly kind: "thunk" }>, aliases: Aliases): void => {
  if (type.effects.length > 0) {fail(type.loc, "a thunk type has no capability parameters of its own; write them on its function type, as in 'thunk {y: Yield} () -> return ()'");}
  requireNamedInside(aliases, type.computation);
};

const validateTypeParameters = (parameters: readonly TypeParameter[]): void => {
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
const requireNoErased = (instance: CapabilityInstance, erased: Readonly<ReadonlySet<string>>): void => {
  const name = (instance.args ?? []).flatMap((argument) => freeTypeVariables(argument, new Set())).find((variable) => erased.has(variable));
  if (name !== undefined) {fail(instance.loc, `capability '${describeCapability(instance)}' cannot take the type parameter '${name}'; a capability's type arguments must be known types`);}
};

const validateCapabilityInstance = (instance: CapabilityInstance, step: Step): void => {
  const capability = step.scope.capabilities.get(instance.capability);
  if (capability === undefined) {fail(instance.loc, `unknown capability '${instance.capability}'`);}
  const args = instance.args ?? [];
  if (capability.parameters.length !== args.length) {
    fail(instance.loc, `capability '${instance.capability}' expects ${capability.parameters.length} type argument(s), found ${args.length}`);
  }
  validateValues(args, "capability type arguments must be value types", step);
  requireNoErased(instance, step.scope.erased);
};

// Two caps in one set are the same effect when their names and type arguments agree; a named one is told apart by its name.
const validateEffectsIn = (effects: readonly EffectReference[], step: Step): void => {
  const seen = new Set<number>();
  for (const effect of effects) {
    validateCapabilityInstance(effect, step);
    const id = requirementId(step.scope.aliases, effect);
    if (seen.has(id)) {fail(effect.loc, `duplicate capability '${effect.name ?? describeCapability(effect)}'`);}
    seen.add(id);
  }
};

const isBuiltinOrVariable = (name: string, scope: TypeScope): boolean => isBuiltinTypeName(name) || scope.variables.has(name);

const requireNoArguments = (type: Extract<Type, { readonly kind: "name" }>): void => {
  if (type.args.length > 0) {fail(type.loc, `type '${type.name}' does not take arguments`);}
};

const requireAliasArity = (type: Extract<Type, { readonly kind: "name" }>, alias: Alias): void => {
  if (alias.parameters.length !== type.args.length) {
    fail(type.loc, `type '${type.name}' expects ${alias.parameters.length} argument(s), found ${type.args.length}`);
  }
};

// The alias body was validated without this signature's type parameters; check the expansion so a cap type argument cannot reach one through the alias.
const validateErasedExpansion = (type: Extract<Type, { readonly kind: "name" }>, step: Step): void => {
  if (type.args.some((argument) => freeTypeVariables(argument, new Set()).some((name) => step.scope.erased.has(name)))) {step.visit(step.scope, normalize(step.scope.aliases, type));}
};

const validateAliasArguments = (type: Extract<Type, { readonly kind: "name" }>, alias: Alias, step: Step): void => {
  requireAliasArity(type, alias);
  validateValues(type.args, "type arguments must be value types", step);
  validateErasedExpansion(type, step);
};

const validateName = (type: Extract<Type, { readonly kind: "name" }>, step: Step): void => {
  if (isBuiltinOrVariable(type.name, step.scope)) {
    requireNoArguments(type);
    return;
  }
  const alias = step.scope.aliases.get(type.name);
  if (alias === undefined) {fail(type.loc, `unknown type '${type.name}'`);}
  validateAliasArguments(type, alias, step);
};

// Each parameter's type sees the parameters before it, and the result all of them.
const validateFunction = (type: Extract<Type, { readonly kind: "function" }>, { scope, visit }: Step): void => {
  validateEffectsIn(type.effects, { scope, visit });
  const named = type.effects.flatMap((effect) => effect.name === undefined ? [] : [nameId(effect.name)]);
  const nested = { ...scope, capabilityVariables: new Set([...scope.capabilityVariables, ...named]) };
  const names = type.parameters.map(({ name }) => name);
  const before = (index: number): ReadonlySet<string> => new Set([...scope.values ?? [], ...names.slice(0, index).filter((name) => name !== undefined)]);
  for (const [index, parameter] of type.parameters.entries()) {visit({ ...nested, values: before(index), valuesOnly: true }, parameter.type);}
  visit({ ...nested, values: before(names.length) }, type.result);
  if (!isComputation(scope.aliases, type.result)) {fail(type.result.loc, "function result must be a computation type");}
};

// A handler type lists each cap instance it handles once.
const validateHandledInstances = (instances: readonly CapabilityInstance[], step: Step): void => {
  const listed = new Set<number>();
  for (const instance of instances) {
    validateCapabilityInstance(instance, step);
    const id = capabilityId(step.scope.aliases, instance);
    if (listed.has(id)) {fail(instance.loc, `duplicate capability '${describeCapability(instance)}'`);}
    listed.add(id);
  }
};

// The cases a union holds, through aliases and nested unions.
const unionCases = (aliases: Aliases, type: Type): readonly Type[] => {
  const expanded = type.kind === "name" && aliases.has(type.name) ? normalize(aliases, type) : type;
  return expanded.kind === "union" ? expanded.items.flatMap((item) => unionCases(aliases, item)) : [expanded];
};
const discriminantOf = (item: Type): bigint => {
  const value = item.kind === "tag" ? tagDiscriminant(item.value) : undefined;
  if (value === undefined) {return fail(item.loc, "a union with a tag that has a discriminant holds only such tags");}
  if (!discriminantFits(value)) {fail(item.loc, `discriminant ${value} does not fit i32`);}
  return value;
};
// Records a case's discriminant; another tag of the union may not have it too.
const claimDiscriminant = (item: Type, seen: Readonly<Map<bigint, string>>): void => {
  const value = discriminantOf(item);
  const spelling = item.kind === "tag" ? item.value : "";
  const earlier = seen.get(value);
  if (earlier !== undefined && earlier !== spelling) {fail(item.loc, `tags \`${earlier}\` and \`${spelling}\` have the same discriminant`);}
  seen.set(value, spelling);
};
// A union with a tag that has a discriminant holds only such tags, with distinct values that fit i32, so a target can
// Represent it by those integers alone.
const validateDiscriminants = (type: Extract<Type, { readonly kind: "union" }>, aliases: Aliases): void => {
  const cases = unionCases(aliases, type);
  if (!cases.some((item) => item.kind === "tag" && tagDiscriminant(item.value) !== undefined)) {return;}
  const seen = new Map<bigint, string>();
  for (const item of cases) {claimDiscriminant(item, seen);}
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
    validateDiscriminants(type, step.scope.aliases);
  },
  name: (type) => (step) => {
    validateName(type, step);
  },
  mu: (type) => ({ scope, visit }) => {
    if (isBuiltinTypeName(type.name)) {fail(type.loc, `type parameter '${type.name}' shadows a built-in type`);}
    visit({ ...scope, variables: new Set([...scope.variables, type.name]) }, type.body);
    requireValueType(scope.aliases, type.body, "mu must bind a value type");
  },
  thunk: (type) => ({ scope, visit }) => {
    validateEffectsIn(type.effects, { scope, visit });
    visit(scope, type.computation);
    if (!isComputation(scope.aliases, type.computation)) {fail(type.loc, "thunk requires a computation type");}
    requireThunkParameters(type, scope.aliases);
    requireCapturesInScope(type.captures, scope, type.loc);
  },
  return: (type) => ({ scope, visit }) => {
    visit(scope, type.value);
    if (isComputation(scope.aliases, type.value)) {fail(type.value.loc, "return requires a value type");}
  },
  function: (type) => (step) => {
    validateFunction(type, step);
  },
  forall: (type) => ({ scope, visit }) => {
    validateTypeParameters(type.parameters);
    const names = type.parameters.map(({ name }) => name);
    visit({ ...scope, variables: new Set([...scope.variables, ...names]), erased: new Set([...scope.erased, ...names]) }, type.body);
    if (!isComputation(scope.aliases, type.body)) {fail(type.body.loc, "forall must quantify a computation type");}
  },
  bundle: (type) => ({ scope, visit }) => {
    for (const entry of type.entries) {
      visit(scope, entry.type);
      const normalized = normalize(scope.aliases, entry.type);
      if (normalized.kind !== "function" && normalized.kind !== "forall") {fail(entry.loc, "bundle entries must have function types");}
    }
  },
  handler: (type) => ({ scope, visit }) => {
    visit(scope, type.result);
    if (isComputation(scope.aliases, type.result)) {fail(type.result.loc, "handler result must be a value type");}
    validateEffectsIn(type.effects, { scope, visit });
    validateHandledInstances(type.capabilities, { scope, visit });
    requireCapturesInScope(type.captures, scope, type.loc);
  },
};

// A value of a recursive type is a heap cell, which holds the Alloc it was built from (ltir.typ 셀 할당).
const holdsThunkOrCell = (aliases: Aliases, type: Type): boolean => {
  const normal = normalize(aliases, type);
  if (normal.kind === "thunk" || normal.kind === "mu") {return true;}
  return (normal.kind === "tuple" || normal.kind === "union") && normal.items.some((item) => holdsThunkOrCell(aliases, item));
};

const validateType = (scope: TypeScope, type: Type): void => {
  if ((type.kind === "name" || type.kind === "tag" || type.kind === "tuple" || type.kind === "union" || type.kind === "mu") && type.captures !== undefined) {
    requireCapturesInScope(type.captures, scope, type.loc);
    if (!holdsThunkOrCell(scope.aliases, type)) {fail(type.loc, "a capture set on a value type requires it to hold a thunk or a heap cell");}
  }
  dispatch(type, validating)({ scope, visit: validateType });
};

const validateValueType = (scope: TypeScope, type: Type, message: string): void => {
  validateType(scope, type);
  requireValueType(scope.aliases, type, message);
};

const validateCapabilityEntries = (scope: TypeScope, entries: readonly BundleTypeEntry[]): void => {
  const tags = new Set<string>();
  for (const entry of entries) {
    if (tags.has(entry.tag)) {fail(entry.loc, `duplicate operation '${entry.tag}'`);}
    tags.add(entry.tag);
    validateType(scope, entry.type);
    const type = normalize(scope.aliases, entry.type);
    if (type.kind !== "function" && type.kind !== "forall") {fail(entry.loc, "capability operations must have function types");}
  }
};

const validateEffectSet = (scope: TypeScope, effects: readonly EffectReference[]): void => {
  validateEffectsIn(effects, { scope, visit: validateType });
};

// A cap instance's operations, at its type arguments, once the instance is checked against its cap's declaration.
const capabilityOperations = (scope: TypeScope, instance: CapabilityInstance): readonly OperationEntry[] => {
  validateCapabilityInstance(instance, { scope, visit: validateType });
  const capability = scope.capabilities.get(instance.capability);
  if (capability === undefined) {throw new Error(`internal error: capability '${instance.capability}' passed validation undeclared`);}
  return instanceOperations(capability, instance);
};

export type { TypeScope };
export { capabilityOperations, requireNoErased, validateEffectSet, validateCapabilityEntries, validateType, validateTypeParameters, validateValueType };

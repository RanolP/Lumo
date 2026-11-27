import type { Alias, Aliases, Capabilities } from "#src/types/declarations.ts";
import type { BundleTypeEntry, Cases, Loc, Type, TypeParameter } from "#src/syntax.ts";
import { isComputation, normalize } from "#src/types/normalize.ts";
import { dispatch } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { validateEffects } from "#src/effects/reference.ts";

// What a type may refer to where it is written.
interface TypeScope {
  readonly aliases: Aliases;
  readonly capabilities: Capabilities;
  readonly variables: Readonly<ReadonlySet<string>>;
  readonly capabilityVariables: Readonly<ReadonlySet<string>>;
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

const requireCapturesInScope = (captures: readonly string[], scope: TypeScope, loc: Loc): void => {
  for (const capture of captures) {
    if (!scope.capabilityVariables.has(capture)) {fail(loc, `capability variable '${capture}' in capture set is not in scope`);}
  }
};

const validateTypeParameters = (parameters: readonly TypeParameter[]): void => {
  const names = new Set<string>();
  for (const parameter of parameters) {
    if (names.has(parameter.name)) {fail(parameter.loc, `duplicate type parameter '${parameter.name}'`);}
    names.add(parameter.name);
    if (parameter.kindAnnotation !== undefined && parameter.kindAnnotation !== "*") {
      fail(parameter.loc, `unsupported kind annotation '${parameter.kindAnnotation}'; v0.1-pre-bootstrap supports only '*'`);
    }
  }
};

const isBuiltinOrVariable = (name: string, scope: TypeScope): boolean => name === "Int" || name === "String" || name === "$never" || scope.variables.has(name);

const requireNoArguments = (type: Extract<Type, { readonly kind: "name" }>): void => {
  if (type.args.length > 0 || type.effectArgs !== undefined) {fail(type.loc, `type '${type.name}' does not take arguments`);}
};

const requireAliasArity = (type: Extract<Type, { readonly kind: "name" }>, alias: Alias): void => {
  if (alias.parameters.length !== type.args.length) {
    fail(type.loc, `type '${type.name}' expects ${alias.parameters.length} argument(s), found ${type.args.length}`);
  }
  const effectArity = type.effectArgs === undefined ? 0 : 1;
  if (alias.effectParameters.length !== effectArity) {
    fail(type.loc, `type '${type.name}' expects ${alias.effectParameters.length} effect set argument(s), found ${effectArity}`);
  }
};

const validateName = (type: Extract<Type, { readonly kind: "name" }>, step: Step): void => {
  if (isBuiltinOrVariable(type.name, step.scope)) {
    requireNoArguments(type);
    return;
  }
  const alias = step.scope.aliases.get(type.name);
  if (alias === undefined) {fail(type.loc, `unknown type '${type.name}'`);}
  requireAliasArity(type, alias);
  if (type.effectArgs !== undefined) {validateEffects(step.scope.capabilities, type.effectArgs);}
  validateValues(type.args, "type arguments must be value types", step);
};

const validateFunction = (type: Extract<Type, { readonly kind: "function" }>, { scope, visit }: Step): void => {
  validateEffects(scope.capabilities, type.effects);
  const named = type.effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [effect.name] : []);
  const nested = { ...scope, capabilityVariables: new Set([...scope.capabilityVariables, ...named]) };
  validateValues(type.parameters, "function parameters must be value types", { scope: nested, visit });
  visit(nested, type.result);
  if (!isComputation(scope.aliases, type.result)) {fail(type.result.loc, "function result must be a computation type");}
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
  },
  name: (type) => (step) => {
    validateName(type, step);
  },
  mu: (type) => ({ scope, visit }) => {
    visit({ ...scope, variables: new Set([...scope.variables, type.name]) }, type.body);
    requireValueType(scope.aliases, type.body, "mu must bind a value type");
  },
  thunk: (type) => ({ scope, visit }) => {
    validateEffects(scope.capabilities, type.effects);
    visit(scope, type.computation);
    if (!isComputation(scope.aliases, type.computation)) {fail(type.loc, "thunk requires a computation type");}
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
    visit({ ...scope, variables: new Set([...scope.variables, ...type.parameters.map(({ name }) => name)]) }, type.body);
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
    validateEffects(scope.capabilities, type.effects);
    for (const capability of type.capabilities) {if (!scope.capabilities.has(capability)) {fail(type.loc, `unknown capability '${capability}'`);}}
    requireCapturesInScope(type.captures, scope, type.loc);
  },
};

const validateType = (scope: TypeScope, type: Type): void => {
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

export type { TypeScope };
export { validateCapabilityEntries, validateType, validateTypeParameters, validateValueType };

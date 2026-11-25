import type { BundleTypeEntry, Type, TypeParameter } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";
import { validateEffects } from "#src/effects/reference.ts";
import type { Alias } from "#src/types/declarations.ts";
import { isComputation, normalize } from "#src/types/normalize.ts";

// A value slot never holds a computation type; a computation crosses into one only under thunk.
const requireValueType = (aliases: ReadonlyMap<string, Alias>, type: Type, message: string): void => {
  if (isComputation(aliases, type)) {fail(type.loc, `${message}; wrap a computation type in thunk`);}
};

export const validateTypeParameters = (parameters: readonly TypeParameter[]): void => {
  const names = new Set<string>();
  for (const parameter of parameters) {
    if (names.has(parameter.name)) {fail(parameter.loc, `duplicate type parameter '${parameter.name}'`);}
    names.add(parameter.name);
    if (parameter.kindAnnotation !== undefined && parameter.kindAnnotation !== "*") {
      fail(parameter.loc, `unsupported kind annotation '${parameter.kindAnnotation}'; v0.1-pre-bootstrap supports only '*'`);
    }
  }
}

export const validateType = (aliases: ReadonlyMap<string, Alias>, capabilities: ReadonlyMap<string, readonly BundleTypeEntry[]>, type: Type, variables: ReadonlySet<string>, capabilityVariables: ReadonlySet<string> = new Set<string>()): void => {
  switch (type.kind) {
    case "tag": { return;
    }
    case "tuple":
    case "union": {
      for (const item of type.items) {
        validateType(aliases, capabilities, item, variables, capabilityVariables);
        requireValueType(aliases, item, `${type.kind} items must be value types`);
      }
      return;
    }
    case "name": {
      if (type.name === "Int" || type.name === "String" || type.name === "$never" || variables.has(type.name)) {
        if (type.args.length > 0 || type.effectArgs !== undefined) {fail(type.loc, `type '${type.name}' does not take arguments`);}
        return;
      }
      const alias = aliases.get(type.name);
      if (alias === undefined) {fail(type.loc, `unknown type '${type.name}'`);}
      if (alias.parameters.length !== type.args.length) {
        fail(type.loc, `type '${type.name}' expects ${alias.parameters.length} argument(s), found ${type.args.length}`);
      }
      const effectArity = type.effectArgs === undefined ? 0 : 1;
      if (alias.effectParameters.length !== effectArity) {
        fail(type.loc, `type '${type.name}' expects ${alias.effectParameters.length} effect set argument(s), found ${effectArity}`);
      }
      if (type.effectArgs !== undefined) {validateEffects(capabilities, type.effectArgs);}
      for (const argument of type.args) {
        validateType(aliases, capabilities, argument, variables, capabilityVariables);
        requireValueType(aliases, argument, "type arguments must be value types");
      }
      return;
    }
    case "mu": {
      const nested = new Set(variables);
      nested.add(type.name);
      validateType(aliases, capabilities, type.body, nested, capabilityVariables);
      requireValueType(aliases, type.body, "mu must bind a value type");
      return;
    }
    case "thunk": {
      validateEffects(capabilities, type.effects);
      validateType(aliases, capabilities, type.computation, variables, capabilityVariables);
      if (!isComputation(aliases, type.computation)) {fail(type.loc, "thunk requires a computation type");}
      for (const capture of type.captures) {
        if (!capabilityVariables.has(capture)) {fail(type.loc, `capability variable '${capture}' in capture set is not in scope`);}
      }
      return;
    }
    case "return": {
      validateType(aliases, capabilities, type.value, variables, capabilityVariables);
      if (isComputation(aliases, type.value)) {fail(type.value.loc, "return requires a value type");}
      return;
    }
    case "function": {
      validateEffects(capabilities, type.effects);
      const nestedCapabilities = new Set(capabilityVariables);
      for (const effect of type.effects) {if (effect.kind === "capability" && effect.name !== undefined) {nestedCapabilities.add(effect.name);}}
      for (const parameter of type.parameters) {
        validateType(aliases, capabilities, parameter, variables, nestedCapabilities);
        requireValueType(aliases, parameter, "function parameters must be value types");
      }
      validateType(aliases, capabilities, type.result, variables, nestedCapabilities);
      if (!isComputation(aliases, type.result)) {fail(type.result.loc, "function result must be a computation type");}
      return;
    }
    case "forall": {
      validateTypeParameters(type.parameters);
      const nested = new Set(variables);
      for (const parameter of type.parameters) {nested.add(parameter.name);}
      validateType(aliases, capabilities, type.body, nested, capabilityVariables);
      if (!isComputation(aliases, type.body)) {fail(type.body.loc, "forall must quantify a computation type");}
      return;
    }
    case "bundle": {
      for (const entry of type.entries) {
        validateType(aliases, capabilities, entry.type, variables, capabilityVariables);
        const normalized = normalize(aliases, entry.type);
        if (normalized.kind !== "function" && normalized.kind !== "forall") {
          fail(entry.loc, "bundle entries must have function types");
        }
      }
      return;
    }
    case "handler": {
      validateType(aliases, capabilities, type.result, variables, capabilityVariables);
      if (isComputation(aliases, type.result)) {fail(type.result.loc, "handler result must be a value type");}
      validateEffects(capabilities, type.effects);
      for (const capability of type.capabilities) {if (!capabilities.has(capability)) {fail(type.loc, `unknown capability '${capability}'`);}}
      for (const capture of type.captures) {
        if (!capabilityVariables.has(capture)) {fail(type.loc, `capability variable '${capture}' in capture set is not in scope`);}
      }
    }
  }
}

export const validateValueType = (aliases: ReadonlyMap<string, Alias>, capabilities: ReadonlyMap<string, readonly BundleTypeEntry[]>, type: Type, variables: ReadonlySet<string>, capabilityVariables: ReadonlySet<string>, message: string): void => {
  validateType(aliases, capabilities, type, variables, capabilityVariables);
  requireValueType(aliases, type, message);
};

export const validateCapabilityEntries = (aliases: ReadonlyMap<string, Alias>, capabilities: ReadonlyMap<string, readonly BundleTypeEntry[]>, entries: readonly BundleTypeEntry[], variables: ReadonlySet<string>): void => {
  const tags = new Set<string>();
  for (const entry of entries) {
    if (tags.has(entry.tag)) {fail(entry.loc, `duplicate operation '${entry.tag}'`);}
    tags.add(entry.tag);
    validateType(aliases, capabilities, entry.type, variables);
    const type = normalize(aliases, entry.type);
    if (type.kind !== "function" && type.kind !== "forall") {fail(entry.loc, "capability operations must have function types");}
  }
}

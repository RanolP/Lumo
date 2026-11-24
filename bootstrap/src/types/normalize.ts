import type { Loc, Type } from "#src/syntax.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Alias } from "#src/types/declarations.ts";
import { substitute } from "#src/types/substitute.ts";

export const normalize = (aliases: ReadonlyMap<string, Alias>, type: Type, depth = 0): Type => {
  if (depth > 64) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind !== "name") {return type;}
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map<string, Type>();
  alias.parameters.forEach((parameter, index) => substitutions.set(parameter.name, element(type.args, index, type.loc)));
  return normalize(aliases, substitute(alias.body, substitutions), depth + 1);
};

export const instantiate = (aliases: ReadonlyMap<string, Alias>, type: Type, arguments_: readonly Type[], loc: Loc): Type => {
  const normalized = normalize(aliases, type);
  if (normalized.kind !== "forall") {
    if (arguments_.length > 0) {fail(loc, "type arguments were supplied to a non-polymorphic function");}
    return normalized;
  }
  if (normalized.parameters.length !== arguments_.length) {
    fail(loc, `function expects ${normalized.parameters.length} type argument(s), found ${arguments_.length}`);
  }
  const substitutions = new Map<string, Type>();
  normalized.parameters.forEach((parameter, index) => substitutions.set(parameter.name, element(arguments_, index, loc)));
  return substitute(normalized.body, substitutions);
};

export const isComputation = (aliases: ReadonlyMap<string, Alias>, type: Type): boolean => {
  const normalized = normalize(aliases, type);
  return normalized.kind === "return" || normalized.kind === "function" || normalized.kind === "forall" || normalized.kind === "handler";
};

export const returnedValue = (aliases: ReadonlyMap<string, Alias>, type: Type): Type => {
  const normalized = normalize(aliases, type);
  return normalized.kind === "return" ? normalized.value : type;
};

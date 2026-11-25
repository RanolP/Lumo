import type { EffectReference, Loc, Type } from "#src/syntax.ts";
import { effectRowsOf, substituteEffectRows } from "#src/effects/row.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Alias } from "#src/types/declarations.ts";
import { substitute } from "#src/types/substitute.ts";

const freshRow = (row: string, used: ReadonlySet<string>): string => {
  let index = 0;
  while (used.has(`${row}$${index}`)) {index += 1;}
  return `${row}$${index}`;
};

// Substitutes the alias's effect row parameter before its type parameters, so a row inside a type argument is never replaced.
// A row the body leaves free is renamed first when the argument mentions it, so the argument's row is not captured.
const substituteAliasEffects = (alias: Alias, argument: readonly EffectReference[]): Type => {
  if (alias.effectParameters.length === 0) {return alias.body;}
  const argumentRows = new Set(argument.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));
  const bodyRows = effectRowsOf(alias.body);
  const used = new Set([...bodyRows, ...argumentRows]);
  const renames = new Map([...bodyRows]
    .filter((row) => !alias.effectParameters.includes(row) && argumentRows.has(row))
    .map((row): [string, readonly EffectReference[]] => [row, [{ kind: "row", row: freshRow(row, used), loc: alias.body.loc }]]));
  return substituteEffectRows(substituteEffectRows(alias.body, renames), new Map(alias.effectParameters.map((parameter) => [parameter, argument])));
};

export const normalize = (aliases: ReadonlyMap<string, Alias>, type: Type, depth = 0): Type => {
  if (depth > 64) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind !== "name") {return type;}
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map<string, Type>();
  alias.parameters.forEach((parameter, index) => substitutions.set(parameter.name, element(type.args, index, type.loc)));
  return normalize(aliases, substitute(substituteAliasEffects(alias, type.effectArgs ?? []), substitutions), depth + 1);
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
  return normalized.kind === "return" || normalized.kind === "function" || normalized.kind === "forall" || normalized.kind === "handler" || normalized.kind === "bundle";
};

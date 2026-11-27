import type { Alias, Aliases } from "#src/types/declarations.ts";
import type { EffectReference, Loc, Type } from "#src/syntax.ts";
import { effectRowsOf, substituteEffectRows } from "#src/effects/row.ts";
import { element, fail } from "#src/diagnostic.ts";
import { substitute } from "#src/types/substitute.ts";

// The type arguments a use site supplies to a polymorphic function, and where it supplies them.
interface Application {
  readonly typeArguments: readonly Type[];
  readonly loc: Loc;
}

// Deeper alias expansion is taken as a cycle through aliases.
const maxAliasDepth = 64;

const freshRow = (row: string, used: Readonly<ReadonlySet<string>>): string => {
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

export const normalize = (aliases: Aliases, type: Type, depth = 0): Type => {
  if (depth > maxAliasDepth) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind !== "name") {return type;}
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map(alias.parameters.map((parameter, index) => [parameter.name, element(type.args, index, type.loc)]));
  return normalize(aliases, substitute(substituteAliasEffects(alias, type.effectArgs ?? []), substitutions), depth + 1);
};

export const instantiate = (aliases: Aliases, type: Type, application: Application): Type => {
  const { typeArguments, loc } = application;
  const normalized = normalize(aliases, type);
  if (normalized.kind !== "forall") {
    if (typeArguments.length > 0) {fail(loc, "type arguments were supplied to a non-polymorphic function");}
    return normalized;
  }
  if (normalized.parameters.length !== typeArguments.length) {
    fail(loc, `function expects ${normalized.parameters.length} type argument(s), found ${typeArguments.length}`);
  }
  return substitute(normalized.body, new Map(normalized.parameters.map((parameter, index) => [parameter.name, element(typeArguments, index, loc)])));
};

export const isComputation = (aliases: Aliases, type: Type): boolean => {
  const normalized = normalize(aliases, type);
  return normalized.kind === "return" || normalized.kind === "function" || normalized.kind === "forall" || normalized.kind === "handler" || normalized.kind === "bundle";
};

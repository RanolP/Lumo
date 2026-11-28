import type { Alias, Aliases } from "#src/types/declarations.ts";
import type { CapabilityInstance, Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import { element, fail } from "#src/diagnostic.ts";
import { dispatch } from "#src/syntax.ts";
import { substitute } from "#src/types/substitute.ts";

// The type arguments a use site supplies to a polymorphic function, and where it supplies them.
interface Application {
  readonly typeArguments: readonly Type[];
  readonly loc: Loc;
}

type EffectSetMap = (effects: readonly EffectReference[]) => readonly EffectReference[];

type Visit = (type: Type) => Type;

type Bound = Readonly<ReadonlyMap<string, number>>;

// One step of keying a type: binders get the next number, so alpha-equivalent types share a key.
interface Keying {
  readonly bound: Bound;
  readonly visit: (type: Type, bound: Bound) => string;
  readonly fresh: () => number;
}

type KeyArgument = (type: Type) => string;

type SameEffect = (source: EffectReference, target: EffectReference) => boolean;

// Deeper alias expansion is taken as a cycle through aliases.
const maxAliasDepth = 64;

const noAliases: Aliases = new Map();

const mappingEffectSets: Cases<Type, (map: EffectSetMap, visit: Visit) => Type> = {
  tag: (type) => () => type,
  name: (type) => (map, visit) => ({ ...type, args: type.args.map(visit), ...(type.effectArgs === undefined ? {} : { effectArgs: map(type.effectArgs) }) }),
  tuple: (type) => (_map, visit) => ({ ...type, items: type.items.map(visit) }),
  union: (type) => (_map, visit) => ({ ...type, items: type.items.map(visit) }),
  mu: (type) => (_map, visit) => ({ ...type, body: visit(type.body) }),
  thunk: (type) => (map, visit) => ({ ...type, effects: map(type.effects), computation: visit(type.computation) }),
  return: (type) => (_map, visit) => ({ ...type, value: visit(type.value) }),
  function: (type) => (map, visit) => ({ ...type, effects: map(type.effects), parameters: type.parameters.map(visit), result: visit(type.result) }),
  forall: (type) => (_map, visit) => ({ ...type, body: visit(type.body) }),
  bundle: (type) => (_map, visit) => ({ ...type, entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) }),
  handler: (type) => (map, visit) => ({ ...type, effects: map(type.effects), result: visit(type.result) }),
};

// Applies `map` to every effect set in a type, including an alias's effect set argument.
const mapEffectSets = (type: Type, map: EffectSetMap): Type => dispatch(type, mappingEffectSets)(map, (item) => mapEffectSets(item, map));

const effectRowsOf = (type: Type): Readonly<ReadonlySet<string>> => {
  const rows = new Set<string>();
  mapEffectSets(type, (items) => {
    for (const effect of items) {if (effect.kind === "row") {rows.add(effect.row);}}
    return items;
  });
  return rows;
};

const instanceKey = (instance: CapabilityInstance, keyArgument: KeyArgument): string => {
  const args = instance.args ?? [];
  // JSON keeps each argument's key one unit, so a comma inside a tag argument cannot shift the boundary between arguments.
  return args.length === 0 ? instance.capability : `${instance.capability}${JSON.stringify(args.map((argument) => keyArgument(argument)))}`;
};

const referenceKey = (effect: EffectReference, keyArgument: KeyArgument): string => effect.kind === "row" ? `..${effect.row}` : `${effect.name ?? ""}:${instanceKey(effect, keyArgument)}`;

// An effect set is a set: the key ignores order and repeats.
const effectSetKey = (effects: readonly EffectReference[], keyArgument: KeyArgument): string => `{${[...new Set(effects.map((effect) => referenceKey(effect, keyArgument)))].toSorted().join(",")}}`;

const keying: Cases<Type, (step: Keying) => string> = {
  tag: (type) => () => `tag:${JSON.stringify(type.value)}`,
  name: (type) => ({ bound, visit }) => `name:${bound.get(type.name) ?? type.name}[${type.args.map((item) => visit(item, bound)).join(",")}]`,
  tuple: (type) => ({ bound, visit }) => `tuple(${type.items.map((item) => visit(item, bound)).join(",")})`,
  union: (type) => ({ bound, visit }) => `union(${type.items.map((item) => visit(item, bound)).join(",")})`,
  thunk: (type) => ({ bound, visit }) => `thunk${effectSetKey(type.effects, (item) => visit(item, bound))}(${visit(type.computation, bound)})at{${type.captures.join(",")}}`,
  return: (type) => ({ bound, visit }) => `return(${visit(type.value, bound)})`,
  function: (type) => ({ bound, visit }) => `fn${effectSetKey(type.effects, (item) => visit(item, bound))}(${type.parameters.map((item) => visit(item, bound)).join(",")})->${visit(type.result, bound)}`,
  bundle: (type) => ({ bound, visit }) => `bundle(${type.entries.map(({ tag, type: entryType }) => `${tag}:${visit(entryType, bound)}`).join(",")})`,
  handler: (type) => ({ bound, visit }) => `handler[${visit(type.result, bound)}]${effectSetKey(type.effects, (item) => visit(item, bound))}for${type.capabilities.map((instance) => instanceKey(instance, (item) => visit(item, bound))).join(",")}at{${type.captures.join(",")}}`,
  mu: (type) => ({ bound, visit, fresh }) => `mu.${visit(type.body, new Map([...bound, [type.name, fresh()]]))}`,
  forall: (type) => ({ bound, visit, fresh }) => `forall${type.parameters.length}.${visit(type.body, new Map([...bound, ...type.parameters.map(({ name }): [string, number] => [name, fresh()])]))}`,
};

// Keys a type after `expand` resolves each alias it meets.
const typeKeyWith = (expand: Visit): KeyArgument => (type) => {
  let next = 0;
  const fresh = (): number => {
    next += 1;
    return next - 1;
  };
  const visit = (current: Type, bound: Bound): string => dispatch(expand(current), keying)({ bound, visit, fresh });
  return visit(type, new Map());
};

const sameEffectWith = (keyArgument: KeyArgument): SameEffect => (source, target) => referenceKey(source, keyArgument) === referenceKey(target, keyArgument);

// Replaces row variables by effect sets; the result is a set, so an effect the body already lists is not repeated.
const substituteEffectRows = (type: Type, substitutions: Readonly<ReadonlyMap<string, readonly EffectReference[]>>, same: SameEffect): Type => mapEffectSets(type, (items) => {
  if (!items.some((effect) => effect.kind === "row" && substitutions.has(effect.row))) {return items;}
  const merged: EffectReference[] = [];
  for (const effect of items.flatMap((item) => item.kind === "row" ? substitutions.get(item.row) ?? [item] : [item])) {
    if (!merged.some((candidate) => same(candidate, effect))) {merged.push(effect);}
  }
  return merged;
});

const freshRow = (row: string, used: Readonly<ReadonlySet<string>>): string => {
  let index = 0;
  while (used.has(`${row}$${index}`)) {index += 1;}
  return `${row}$${index}`;
};

// Substitutes the alias's effect row parameter before its type parameters, so a row inside a type argument is never replaced.
// A row the body leaves free is renamed first when the argument mentions it, so the argument's row is not captured.
const substituteAliasEffects = (alias: Alias, argument: readonly EffectReference[], same: SameEffect): Type => {
  if (alias.effectParameters.length === 0) {return alias.body;}
  const argumentRows = new Set(argument.flatMap((effect) => effect.kind === "row" ? [effect.row] : []));
  const bodyRows = effectRowsOf(alias.body);
  const used = new Set([...bodyRows, ...argumentRows]);
  const renames = new Map([...bodyRows]
    .filter((row) => !alias.effectParameters.includes(row) && argumentRows.has(row))
    .map((row): [string, readonly EffectReference[]] => [row, [{ kind: "row", row: freshRow(row, used), loc: alias.body.loc }]]));
  return substituteEffectRows(substituteEffectRows(alias.body, renames, same), new Map(alias.effectParameters.map((parameter) => [parameter, argument])), same);
};

const normalize = (aliases: Aliases, type: Type, depth = 0): Type => {
  if (depth > maxAliasDepth) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind !== "name") {return type;}
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map(alias.parameters.map((parameter, index) => [parameter.name, element(type.args, index, type.loc)]));
  const same = sameEffectWith(typeKeyWith((item) => normalize(aliases, item)));
  return normalize(aliases, substitute(substituteAliasEffects(alias, type.effectArgs ?? [], same), substitutions), depth + 1);
};

// A handler value's bundles follow this order, so a destructuring finds a cap by its instance whatever order the handler's type lists them in; same-named instances keep their written order.
const inCapabilityOrder = <Instance extends CapabilityInstance>(instances: readonly Instance[]): readonly Instance[] => instances.toSorted((left, right) => left.capability < right.capability ? -1 : Number(left.capability > right.capability));

const typeKey = (aliases: Aliases, type: Type): string => typeKeyWith((item) => normalize(aliases, item))(type);

// A cap instance's identity: its cap name and its normalized type arguments, so Raise[String] and Raise[Int] are different effects.
// Effect sets, row subtraction, handler lookup, equivalence and the runtime capability slots all compare caps through this key.
const capabilityKey = (aliases: Aliases, instance: CapabilityInstance): string => instanceKey(instance, (argument) => typeKey(aliases, argument));

const effectIdentity = (aliases: Aliases, effect: EffectReference): string => referenceKey(effect, (argument) => typeKey(aliases, argument));

const effectKey = (effects: readonly EffectReference[], aliases: Aliases = noAliases): string => effectSetKey(effects, (argument) => typeKey(aliases, argument));

const sameEffect = (aliases: Aliases, source: EffectReference, target: EffectReference): boolean => effectIdentity(aliases, source) === effectIdentity(aliases, target);

const instantiate = (aliases: Aliases, type: Type, application: Application): Type => {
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

const isComputation = (aliases: Aliases, type: Type): boolean => {
  const normalized = normalize(aliases, type);
  return normalized.kind === "return" || normalized.kind === "function" || normalized.kind === "forall" || normalized.kind === "handler" || normalized.kind === "bundle";
};

export { capabilityKey, effectIdentity, effectKey, inCapabilityOrder, instantiate, isComputation, mapEffectSets, normalize, sameEffect, typeKey };

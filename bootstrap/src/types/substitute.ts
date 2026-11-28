import type { CapabilityInstance, Cases, EffectReference, Type } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

type Visit = (type: Type) => Type;

interface Renaming {
  readonly from: string;
  readonly to: string;
}

type Substitutions = Readonly<ReadonlyMap<string, Type>>;

const noNames: Readonly<ReadonlySet<string>> = new Set();

const mapInstance = <Instance extends CapabilityInstance>(instance: Instance, visit: Visit): Instance => instance.args === undefined ? instance : { ...instance, args: instance.args.map(visit) };

const mapEffects = (effects: readonly EffectReference[], visit: Visit): readonly EffectReference[] => effects.map((effect) => effect.kind === "row" ? effect : mapInstance(effect, visit));

const instanceArguments = (instances: readonly CapabilityInstance[]): readonly Type[] => instances.flatMap((instance) => instance.args ?? []);

const effectArguments = (effects: readonly EffectReference[]): readonly Type[] => instanceArguments(effects.flatMap((effect) => effect.kind === "row" ? [] : [effect]));

// Rebuilds a type with `visit` applied to each type directly inside it, a cap's type arguments included; a binder's body is visited like any other child.
const mappingChildren: Cases<Type, (visit: Visit) => Type> = {
  tag: (type) => () => type,
  name: (type) => (visit) => ({ ...type, args: type.args.map(visit), ...(type.effectArgs === undefined ? {} : { effectArgs: mapEffects(type.effectArgs, visit) }) }),
  tuple: (type) => (visit) => ({ ...type, items: type.items.map(visit) }),
  union: (type) => (visit) => ({ ...type, items: type.items.map(visit) }),
  mu: (type) => (visit) => ({ ...type, body: visit(type.body) }),
  thunk: (type) => (visit) => ({ ...type, effects: mapEffects(type.effects, visit), computation: visit(type.computation) }),
  return: (type) => (visit) => ({ ...type, value: visit(type.value) }),
  function: (type) => (visit) => ({ ...type, effects: mapEffects(type.effects, visit), parameters: type.parameters.map(visit), result: visit(type.result) }),
  forall: (type) => (visit) => ({ ...type, body: visit(type.body) }),
  bundle: (type) => (visit) => ({ ...type, entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) }),
  handler: (type) => (visit) => ({ ...type, result: visit(type.result), effects: mapEffects(type.effects, visit), capabilities: type.capabilities.map((instance) => mapInstance(instance, visit)) }),
};

const mapChildTypes = (type: Type, visit: Visit): Type => dispatch(type, mappingChildren)(visit);

// The types directly inside a type, in the order mapChildTypes visits them.
const childrenOf: Cases<Type, readonly Type[]> = {
  tag: () => [],
  name: (type) => [...type.args, ...effectArguments(type.effectArgs ?? [])],
  tuple: (type) => type.items,
  union: (type) => type.items,
  mu: (type) => [type.body],
  thunk: (type) => [...effectArguments(type.effects), type.computation],
  return: (type) => [type.value],
  function: (type) => [...effectArguments(type.effects), ...type.parameters, type.result],
  forall: (type) => [type.body],
  bundle: (type) => type.entries.map((entry) => entry.type),
  handler: (type) => [type.result, ...effectArguments(type.effects), ...instanceArguments(type.capabilities)],
};

const boundBy = (type: Type): readonly string[] => {
  if (type.kind === "mu") {return [type.name];}
  if (type.kind === "forall") {return type.parameters.map(({ name }) => name);}
  return [];
};

const freeTypeVariables = (type: Type, bound: Readonly<ReadonlySet<string>>): readonly string[] => {
  const own = type.kind === "name" && !bound.has(type.name) && type.name !== "Int" && type.name !== "String" ? [type.name] : [];
  const binders = boundBy(type);
  const nested = binders.length === 0 ? bound : new Set([...bound, ...binders]);
  return [...own, ...dispatch(type, childrenOf).flatMap((child) => freeTypeVariables(child, nested))];
};

const substitutionFreeVariables = (substitutions: Substitutions): Readonly<ReadonlySet<string>> => new Set([...substitutions.values()].flatMap((replacement) => freeTypeVariables(replacement, noNames)));

const freshTypeName = (base: string, body: Type, substitutions: Substitutions): string => {
  const used = new Set([...substitutions.keys(), ...freeTypeVariables(body, noNames), ...substitutionFreeVariables(substitutions)]);
  let index = 0;
  while (used.has(`${base}$${index}`)) {index += 1;}
  return `${base}$${index}`;
};

const renameTypeVariable = (type: Type, renaming: Renaming): Type => {
  if (boundBy(type).includes(renaming.from)) {return type;}
  const renamed = mapChildTypes(type, (child) => renameTypeVariable(child, renaming));
  return renamed.kind === "name" && renamed.name === renaming.from ? { ...renamed, name: renaming.to } : renamed;
};

const substituteMu = (type: Extract<Type, { readonly kind: "mu" }>, substitutions: Substitutions, visit: (type: Type, substitutions: Substitutions) => Type): Type => {
  const nested = new Map(substitutions);
  nested.delete(type.name);
  if (!substitutionFreeVariables(nested).has(type.name)) {return { ...type, body: visit(type.body, nested) };}
  const fresh = freshTypeName(type.name, type.body, nested);
  return { ...type, name: fresh, body: visit(renameTypeVariable(type.body, { from: type.name, to: fresh }), nested) };
};

const substituteForall = (type: Extract<Type, { readonly kind: "forall" }>, substitutions: Substitutions, visit: (type: Type, substitutions: Substitutions) => Type): Type => {
  const nested = new Map(substitutions);
  for (const parameter of type.parameters) {nested.delete(parameter.name);}
  const free = substitutionFreeVariables(nested);
  let { body } = type;
  const parameters = type.parameters.map((parameter) => {
    if (!free.has(parameter.name)) {return { ...parameter };}
    const fresh = freshTypeName(parameter.name, body, nested);
    body = renameTypeVariable(body, { from: parameter.name, to: fresh });
    return { ...parameter, name: fresh };
  });
  return { ...type, parameters, body: visit(body, nested) };
};

const substitute = (type: Type, substitutions: Substitutions): Type => {
  if (type.kind === "name" && type.args.length === 0) {
    const replacement = substitutions.get(type.name);
    if (replacement !== undefined) {return replacement;}
  }
  if (type.kind === "mu") {return substituteMu(type, substitutions, substitute);}
  if (type.kind === "forall") {return substituteForall(type, substitutions, substitute);}
  return mapChildTypes(type, (child) => substitute(child, substitutions));
};

const substituteEffects = (effects: readonly EffectReference[], substitutions: Substitutions): readonly EffectReference[] => mapEffects(effects, (child) => substitute(child, substitutions));

export { freeTypeVariables, mapChildTypes, substitute, substituteEffects };

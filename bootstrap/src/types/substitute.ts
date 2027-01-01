import type { CapabilityInstance, Capture, Cases, EffectReference, Type } from "#src/syntax.ts";
import { changed, dispatch } from "#src/syntax.ts";
import { isBuiltinTypeName } from "#src/types/integers.ts";

type Visit = (type: Type) => Type;

interface Renaming {
  readonly from: string;
  readonly to: string;
}

type Substitutions = Readonly<ReadonlyMap<string, Type>>;

const noNames: Readonly<ReadonlySet<string>> = new Set();

const mapInstance = <Instance extends CapabilityInstance>(instance: Instance, visit: Visit): Instance => instance.args === undefined ? instance : { ...instance, args: instance.args.map(visit) };

const mapEffects = (effects: readonly EffectReference[], visit: Visit): readonly EffectReference[] => effects.map((effect) => mapInstance(effect, visit));

const instanceArguments = (instances: readonly CapabilityInstance[]): readonly Type[] => instances.flatMap((instance) => instance.args ?? []);

const effectArguments = (effects: readonly EffectReference[]): readonly Type[] => instanceArguments(effects);

// Rebuilds a type with `visit` applied to each type directly inside it, a cap's type arguments included; a binder's body is visited like any other child.
const mappingChildren: Cases<Type, (visit: Visit) => Type> = {
  tag: (type) => (visit) => type.args === undefined ? type : changed(type, { args: type.args.map(visit) }),
  name: (type) => (visit) => changed(type, { args: type.args.map(visit) }),
  tuple: (type) => (visit) => changed(type, { items: type.items.map(visit) }),
  union: (type) => (visit) => changed(type, { items: type.items.map(visit) }),
  mu: (type) => (visit) => changed(type, { body: visit(type.body) }),
  thunk: (type) => (visit) => changed(type, { effects: mapEffects(type.effects, visit), computation: visit(type.computation) }),
  return: (type) => (visit) => changed(type, { value: visit(type.value) }),
  function: (type) => (visit) => changed(type, { effects: mapEffects(type.effects, visit), parameters: type.parameters.map((parameter) => ({ ...parameter, type: visit(parameter.type) })), result: visit(type.result) }),
  forall: (type) => (visit) => changed(type, { body: visit(type.body) }),
  bundle: (type) => (visit) => changed(type, { entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) }),
  handler: (type) => (visit) => changed(type, { result: visit(type.result), effects: mapEffects(type.effects, visit), capabilities: type.capabilities.map((instance) => mapInstance(instance, visit)) }),
};

// A capture names a cap-name variable by its type arguments, which are types inside the type too.
const captureArguments = (captures: readonly Capture[]): readonly Type[] => captures.flatMap((capture) => capture.kind === "variable" ? capture.args ?? [] : []);
const capturedArguments = (type: Type): readonly Type[] => "captures" in type ? captureArguments(type.captures ?? []) : [];

const mapCaptures = (type: Type, visit: Visit): Type => "captures" in type && type.captures !== undefined && capturedArguments(type).length > 0 ? changed(type, { captures: type.captures.map((capture) => capture.kind === "variable" && capture.args !== undefined ? { ...capture, args: capture.args.map(visit) } : capture) }) : type;

const mapChildTypes = (type: Type, visit: Visit): Type => mapCaptures(dispatch(type, mappingChildren)(visit), visit);

// The types directly inside a type, in the order mapChildTypes visits them.
const childrenOf: Cases<Type, readonly Type[]> = {
  tag: (type) => type.args ?? [],
  name: (type) => type.args,
  tuple: (type) => type.items,
  union: (type) => type.items,
  mu: (type) => [type.body],
  thunk: (type) => [...effectArguments(type.effects), type.computation],
  return: (type) => [type.value],
  function: (type) => [...effectArguments(type.effects), ...type.parameters.map(({ type: parameter }) => parameter), type.result],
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
  const own = type.kind === "name" && !bound.has(type.name) && !isBuiltinTypeName(type.name) ? [type.name] : [];
  const binders = boundBy(type);
  const nested = binders.length === 0 ? bound : new Set([...bound, ...binders]);
  return [...own, ...[...dispatch(type, childrenOf), ...capturedArguments(type)].flatMap((child) => freeTypeVariables(child, nested))];
};

const substitutionFreeVariables = (substitutions: Substitutions): Readonly<ReadonlySet<string>> => new Set([...substitutions.values()].flatMap((replacement) => freeTypeVariables(replacement, noNames)));

const freshTypeName = (base: string, body: Type, substitutions: Substitutions): string => {
  const used = new Set([...substitutions.keys(), ...freeTypeVariables(body, noNames), ...substitutionFreeVariables(substitutions)]);
  let index = 0;
  // LTIR identifiers are letters, digits and `_`, so the fresh name ends in `_` and a number.
  while (used.has(`${base}_${index}`)) {index += 1;}
  return `${base}_${index}`;
};

const renameTypeVariable = (type: Type, renaming: Renaming): Type => {
  if (boundBy(type).includes(renaming.from)) {return type;}
  const inner = mapChildTypes(type, (child) => renameTypeVariable(child, renaming));
  return inner.kind === "name" && inner.name === renaming.from ? changed(inner, { name: renaming.to }) : inner;
};

const substituteMu = (type: Extract<Type, { readonly kind: "mu" }>, substitutions: Substitutions, visit: (type: Type, substitutions: Substitutions) => Type): Type => {
  const nested = new Map(substitutions);
  nested.delete(type.name);
  if (!substitutionFreeVariables(nested).has(type.name)) {return changed(type, { body: visit(type.body, nested) });}
  const fresh = freshTypeName(type.name, type.body, nested);
  return changed(type, { name: fresh, body: visit(renameTypeVariable(type.body, { from: type.name, to: fresh }), nested) });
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
  return changed(type, { parameters, body: visit(body, nested) });
};

const substituteName = (type: Extract<Type, { readonly kind: "name" }>, substitutions: Substitutions): Type => {
  const replacement = substitutions.get(type.name);
  if (replacement === undefined) {return type;}
  if (type.captures !== undefined && (replacement.kind === "name" || replacement.kind === "tag" || replacement.kind === "tuple" || replacement.kind === "union" || replacement.kind === "mu" || replacement.kind === "thunk")) {return changed(replacement, { captures: type.captures });}
  return replacement;
};

const substitute = (type: Type, substitutions: Substitutions): Type => {
  if (type.kind === "name" && type.args.length === 0) {return substituteName(type, substitutions);}
  if (type.kind === "mu") {return substituteMu(type, substitutions, substitute);}
  if (type.kind === "forall") {return substituteForall(type, substitutions, substitute);}
  return mapChildTypes(type, (child) => substitute(child, substitutions));
};

const substituteEffects = (effects: readonly EffectReference[], substitutions: Substitutions): readonly EffectReference[] => mapEffects(effects, (child) => substitute(child, substitutions));

// The types directly inside a type, a cap's and a capture's type arguments included.
const childTypes = (type: Type): readonly Type[] => [...dispatch(type, childrenOf), ...capturedArguments(type)];

// The type with the values its captures name renamed. A function type inside that binds a name keeps its own.
const renamedCaptures = (type: Type, names: Readonly<ReadonlyMap<string, string>>): Type => {
  if (names.size === 0) {return type;}
  const own = type.kind === "function" ? type.parameters.map(({ name }) => name) : [];
  const inside = new Map([...names].filter(([name]: readonly [string, string]) => !own.includes(name)));
  const inner = mapChildTypes(type, (child) => renamedCaptures(child, inside));
  if (!("captures" in inner) || inner.captures === undefined) {return inner;}
  return changed(inner, { captures: inner.captures.map((capture) => capture.kind === "variable" && capture.args === undefined ? { kind: "variable", name: names.get(capture.name) ?? capture.name } : capture) });
};

export { childTypes, freeTypeVariables, mapChildTypes, renamedCaptures, substitute, substituteEffects };

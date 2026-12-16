import type { CapabilityInstance, Capture, Cases, EffectReference, Type } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";
import { isBuiltinTypeName } from "#src/types/integers.ts";

type Visit = (type: Type) => Type;

interface Renaming {
  readonly from: string;
  readonly to: string;
}

type Substitutions = Readonly<ReadonlyMap<string, Type | { readonly kind: "captureSet"; readonly captures: readonly Capture[] }>>;

const noNames: Readonly<ReadonlySet<string>> = new Set();

const mapInstance = <Instance extends CapabilityInstance>(instance: Instance, visit: Visit): Instance => instance.args === undefined ? instance : { ...instance, args: instance.args.map(visit) };

const mapEffects = (effects: readonly EffectReference[], visit: Visit): readonly EffectReference[] => effects.map((effect) => mapInstance(effect, visit));

const instanceArguments = (instances: readonly CapabilityInstance[]): readonly Type[] => instances.flatMap((instance) => instance.args ?? []);

const effectArguments = (effects: readonly EffectReference[]): readonly Type[] => instanceArguments(effects);

// Rebuilds a type with `visit` applied to each type directly inside it, a cap's type arguments included; a binder's body is visited like any other child.
const mappingChildren: Cases<Type, (visit: Visit) => Type> = {
  tag: (type) => (visit) => type.args === undefined ? type : { ...type, args: type.args.map(visit) },
  name: (type) => (visit) => ({ ...type, args: type.args.map(visit) }),
  tuple: (type) => (visit) => ({ ...type, items: type.items.map(visit) }),
  union: (type) => (visit) => ({ ...type, items: type.items.map(visit) }),
  mu: (type) => (visit) => ({ ...type, body: visit(type.body) }),
  thunk: (type) => (visit) => ({ ...type, effects: mapEffects(type.effects, visit), computation: visit(type.computation) }),
  return: (type) => (visit) => ({ ...type, value: visit(type.value) }),
  function: (type) => (visit) => ({ ...type, effects: mapEffects(type.effects, visit), parameters: type.parameters.map((parameter) => ({ ...parameter, type: visit(parameter.type) })), result: visit(type.result) }),
  forall: (type) => (visit) => ({ ...type, body: visit(type.body) }),
  bundle: (type) => (visit) => ({ ...type, entries: type.entries.map((entry) => ({ ...entry, type: visit(entry.type) })) }),
  handler: (type) => (visit) => ({ ...type, result: visit(type.result), effects: mapEffects(type.effects, visit), capabilities: type.capabilities.map((instance) => mapInstance(instance, visit)) }),
};

// A capture names a cap-name variable by its type arguments, which are types inside the type too.
const captureArguments = (captures: readonly Capture[]): readonly Type[] => captures.flatMap((capture) => capture.kind === "variable" ? capture.args ?? [] : []);
const capturedArguments = (type: Type): readonly Type[] => "captures" in type ? captureArguments(type.captures ?? []) : [];

const mapCaptures = (type: Type, visit: Visit): Type => "captures" in type && type.captures !== undefined && capturedArguments(type).length > 0 ? { ...type, captures: type.captures.map((capture) => capture.kind === "variable" && capture.args !== undefined ? { ...capture, args: capture.args.map(visit) } : capture) } : type;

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
  const captures = "captures" in type ? (type.captures ?? []).flatMap((capture) => capture.kind === "variable" && capture.args === undefined && !nested.has(capture.name) ? [capture.name] : []) : [];
  return [...own, ...captures, ...[...dispatch(type, childrenOf), ...capturedArguments(type)].flatMap((child) => freeTypeVariables(child, nested))];
};

const substitutionFreeVariables = (substitutions: Substitutions): Readonly<ReadonlySet<string>> => new Set([...substitutions.values()].flatMap((replacement) => replacement.kind === "captureSet" ? replacement.captures.flatMap((capture) => capture.kind === "variable" ? [capture.name, ...captureArguments([capture]).flatMap((argument) => freeTypeVariables(argument, noNames))] : []) : freeTypeVariables(replacement, noNames)));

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
  const renamed = "captures" in inner && inner.captures !== undefined ? { ...inner, captures: inner.captures.map((capture) => capture.kind === "variable" && capture.args === undefined && capture.name === renaming.from ? { ...capture, name: renaming.to } : capture) } : inner;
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

const substituteName = (type: Extract<Type, { readonly kind: "name" }>, substitutions: Substitutions): Type => {
  const replacement = substitutions.get(type.name);
  if (replacement === undefined || replacement.kind === "captureSet") {return type;}
  if (type.captures !== undefined && (replacement.kind === "name" || replacement.kind === "tag" || replacement.kind === "tuple" || replacement.kind === "union" || replacement.kind === "mu" || replacement.kind === "thunk")) {return { ...replacement, captures: type.captures };}
  return replacement;
};

// A capture written twice, as giving a capture variable its set can repeat one already there, is kept once. Captures
// Written apart that are one variable stay for normalize to merge (normalize.ts, distinctCaptures), as this module
// Comes before the keys that tell them apart.
const writtenText = (capture: Capture): string => JSON.stringify(capture, (key, value: unknown) => key === "loc" ? undefined : value);
const writtenOnce = (captures: readonly Capture[]): readonly Capture[] => {
  const texts = captures.map((capture) => writtenText(capture));
  return captures.filter((_capture, index) => texts.indexOf(texts[index] ?? "") === index);
};

const substitute = (type: Type, substitutions: Substitutions): Type => {
  // A capture type variable stands for the capture set it is given.
  const captures = "captures" in type && type.captures !== undefined ? writtenOnce(type.captures.flatMap((capture) => {
    const replacement = capture.kind === "variable" && capture.args === undefined ? substitutions.get(capture.name) : undefined;
    return replacement?.kind === "captureSet" ? replacement.captures : [capture];
  })) : undefined;
  const captured = captures === undefined ? type : { ...type, captures };
  if (captured.kind === "name" && captured.args.length === 0) {return substituteName(captured, substitutions);}
  if (captured.kind === "mu") {return substituteMu(captured, substitutions, substitute);}
  if (captured.kind === "forall") {return substituteForall(captured, substitutions, substitute);}
  return mapChildTypes(captured, (child) => substitute(child, substitutions));
};

const substituteEffects = (effects: readonly EffectReference[], substitutions: Substitutions): readonly EffectReference[] => mapEffects(effects, (child) => substitute(child, substitutions));

export { freeTypeVariables, mapChildTypes, substitute, substituteEffects };

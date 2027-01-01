import type { Alias, Aliases } from "#src/types/declarations.ts";
import type { CapabilityInstance, Capture, Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import { bug, element, fail, nowhere } from "#src/diagnostic.ts";
import { changed, dispatch, made, numberOf } from "#src/syntax.ts";
import { childTypes, renamedCaptures, substitute } from "#src/types/substitute.ts";
import { instanceKey, typeKeyWith, withoutCaptures } from "#src/types/type-key.ts";
import { structureId } from "#src/types/interning.ts";

// The type arguments a use site supplies to a polymorphic function, and where it supplies them.
interface Application {
  readonly typeArguments: readonly Type[];
  readonly loc: Loc;
}

type Visit = (type: Type) => Type;

// Deeper alias expansion is taken as a cycle through aliases.
const maxAliasDepth = 64;

const noAliases: Aliases = new Map();

// Aggregate locality follows its held thunks when the aggregate is unpacked or unrolled.
const captureValue = (type: Type, captures: readonly Capture[], scene: { readonly aliases: Aliases; readonly expand: Visit }): Type => {
  const { aliases, expand } = scene;
  const normal = expand(type);
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  if (normal.kind === "thunk") {return changed(normal, { captures: distinctCaptures(aliases, [...normal.captures, ...captures]) });}
  if (normal.kind === "tuple" || normal.kind === "union") {return changed(normal, { items: normal.items.map((item) => captureValue(item, captures, scene)) });}
  // A recursive value is a heap cell, local wherever the aggregate holding it is.
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  if (normal.kind === "mu") {return changed(normal, { captures: distinctCaptures(aliases, [...normal.captures ?? [], ...captures]), body: captureValue(normal.body, captures, scene) });}
  return normal;
};

type NameType = Extract<Type, { readonly kind: "name" }>;

const aliasBody = (alias: Alias, args: readonly Type[]): Type => substitute(alias.body, new Map(alias.parameters.map((parameter, index) => [parameter.name, element(args, index)])));

// Whether the aliases the type stands for come to an end, which validateType asks wherever a program writes one. An alias
// Given the wrong number of arguments is told of where it is written.
const expands = (aliases: Aliases, type: Type, depth = 0): boolean => {
  const alias = type.kind === "name" ? aliases.get(type.name) : undefined;
  if (type.kind !== "name" || alias === undefined || alias.parameters.length !== type.args.length) {return true;}
  return depth < maxAliasDepth && expands(aliases, aliasBody(alias, type.args), depth + 1);
};

const expandAlias = (aliases: Aliases, type: NameType, expand: Visit): Type => {
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const expanded = expand(aliasBody(alias, type.args));
  if (type.captures === undefined) {return expanded;}
  if (expanded.kind === "name" || expanded.kind === "tag" || expanded.kind === "tuple" || expanded.kind === "union" || expanded.kind === "mu" || expanded.kind === "thunk" || expanded.kind === "handler") {
    return expand(changed(expanded, { captures: type.captures }));
  }
  return bug(nowhere, "a capture set on a value type requires it to hold a thunk");
};

const normalizeAt = (aliases: Aliases, type: Type, depth: number): Type => {
  if (depth > maxAliasDepth) {bug(nowhere, "a type whose aliases have no end was not rejected");}
  if (type.kind === "tuple" || type.kind === "union") {
    return type.captures === undefined ? type : changed(type, { items: type.items.map((item) => captureValue(item, type.captures ?? [], { aliases, expand: (child) => normalizeAt(aliases, child, 0) })) });
  }
  if (type.kind === "mu") {return type.captures === undefined ? type : changed(type, { body: captureValue(type.body, type.captures, { aliases, expand: (child) => normalizeAt(aliases, child, 0) }) });}
  if (type.kind !== "name") {return type;}
  return expandAlias(aliases, type, (child) => normalizeAt(aliases, child, depth + 1));
};

const normalForms = new WeakMap<Aliases, WeakMap<Type, Type>>();

// An alias map does not change once built, so each type object is normalized once per alias map.
const normalize = (aliases: Aliases, type: Type, depth = 0): Type => {
  if (depth > 0) {return normalizeAt(aliases, type, depth);}
  const known = normalForms.get(aliases) ?? new WeakMap<Type, Type>();
  normalForms.set(aliases, known);
  const cached = known.get(type);
  if (cached !== undefined) {return cached;}
  const normal = normalizeAt(aliases, type, depth);
  known.set(type, normal);
  return normal;
};

// A handler value's bundles follow this order, so a destructuring finds a cap by its instance whatever order the handler's type lists them in; same-named instances keep their written order.
const inCapabilityOrder = <Instance extends CapabilityInstance>(instances: readonly Instance[]): readonly Instance[] => instances.toSorted((left, right) => left.capability < right.capability ? -1 : Number(left.capability > right.capability));

const typeKey = (aliases: Aliases, type: Type): string => typeKeyWith((item) => normalize(aliases, item))(type);

// The form two types share exactly when they are one type: every alias expanded, and what identity does not see taken out,
// So that types are one type exactly when their canonical forms are one object. Identity does not see the names binders
// Have, a tuple's labels, the order and repeats of a capture or effect set, and the locality of a cap's or tag's argument.
// A binder is named by how many binders are nested in it, which its own body decides, so a part's form does not depend
// On what is around it and is worked out once.
const canonicalForms = new WeakMap<Aliases, WeakMap<Type, Type>>();
const depths = new WeakMap<Type, number>();
// No LTIR, LMIR or optimizer name begins with `~`, so a binder's canonical name meets no name of the program.
const binderAt = (depth: number): string => `~${depth}`;
const variable = (name: string): Type => made({ kind: "name", name, args: [] });
const depthOf = (type: Type): number => {
  const known = depths.get(type);
  if (known !== undefined) {return known;}
  const inner = Math.max(0, ...childTypes(type).map((child) => depthOf(child)));
  let own = 0;
  if (type.kind === "mu") {own = 1;} else if (type.kind === "forall" || type.kind === "function") {own = type.parameters.length;}
  depths.set(type, inner + own);
  return inner + own;
};
const inOrder = <Item>(items: readonly Item[], spell: (item: Item) => string): readonly Item[] => {
  const spelled = new Map(items.map((item) => [spell(item), item] as const));
  return [...spelled.keys()].toSorted().flatMap((key) => spelled.get(key) ?? []);
};
const spelledArgs = (args: readonly Type[] | undefined): string => (args ?? []).map((argument) => numberOf(argument)).join(",");

const canonical = (aliases: Aliases, type: Type): Type => {
  const forms = canonicalForms.get(aliases) ?? new WeakMap<Type, Type>();
  canonicalForms.set(aliases, forms);
  const visit = (current: Type): Type => {
    const known = forms.get(current);
    if (known !== undefined) {return known;}
    // eslint-disable-next-line no-use-before-define -- a type's form is made of its parts'
    const form = dispatch(normalize(aliases, current), forming);
    forms.set(current, form);
    return form;
  };
  const local = (argument: Type): Type => visit(withoutCaptures(argument));
  const argued = (args: readonly Type[] | undefined): { readonly args?: readonly Type[] } => args === undefined || args.length === 0 ? {} : { args: args.map((argument) => local(argument)) };
  const effectsOf = (effects: readonly EffectReference[]): readonly EffectReference[] => inOrder(effects.map((effect): EffectReference => ({ kind: "capability", ...effect.name === undefined ? {} : { name: effect.name }, capability: effect.capability, ...argued(effect.args) })), ({ name, capability, args }) => `${name ?? ""}:${capability}[${spelledArgs(args)}]`);
  const capturesIn = (captures: readonly Capture[]): readonly Capture[] => inOrder(captures.map((capture): Capture => capture.kind === "scope" ? capture : { kind: "variable", name: capture.name, ...argued(capture.args) }), (capture) => capture.kind === "scope" ? `@${capture.scope}` : `${capture.name}[${spelledArgs(capture.args)}]`);
  const held = (captures: readonly Capture[] | undefined): { readonly captures?: readonly Capture[] } => captures === undefined || captures.length === 0 ? {} : { captures: capturesIn(captures) };
  const forming: Cases<Type, Type> = {
    tag: (normal) => made({ kind: "tag", value: normal.value, ...argued(normal.args), ...held(normal.captures) }),
    name: (normal) => made({ kind: "name", name: normal.name, args: normal.args.map((item) => visit(item)), ...held(normal.captures) }),
    tuple: (normal) => made({ kind: "tuple", items: normal.items.map((item) => visit(item)), ...held(normal.captures) }),
    union: (normal) => made({ kind: "union", items: normal.items.map((item) => visit(item)), ...held(normal.captures) }),
    thunk: (normal) => made({ kind: "thunk", aborts: normal.aborts && normal.computation.kind === "return", effects: effectsOf(normal.effects), computation: visit(normal.computation), captures: capturesIn(normal.captures) }),
    return: (normal) => made({ kind: "return", value: visit(normal.value) }),
    bundle: (normal) => made({ kind: "bundle", entries: normal.entries.map(({ tag, type: entry }) => ({ tag, type: visit(entry) })) }),
    handler: (normal) => made({ kind: "handler", result: visit(normal.result), effects: effectsOf(normal.effects), capabilities: normal.capabilities.map(({ capability, args }) => ({ capability, ...argued(args) })), captures: capturesIn(normal.captures) }),
    mu: (normal) => {
      const body = visit(normal.body);
      const name = binderAt(depthOf(body));
      const binder = new Map([[normal.name, variable(name)]]);
      return made({ kind: "mu", name, body: substitute(body, binder), ...held(normal.captures) });
    },
    forall: (normal) => {
      const body = visit(normal.body);
      const depth = depthOf(body);
      const parameters = normal.parameters.map(({ kindAnnotation }, index) => ({ name: binderAt(depth + index), kindAnnotation: kindAnnotation ?? "*" }));
      const binders = new Map(normal.parameters.map((parameter, index) => [parameter.name, variable(element(parameters, index).name)]));
      return made({ kind: "forall", parameters, body: substitute(body, binders) });
    },
    function: (normal) => {
      const plain = made({ kind: "function", aborts: normal.aborts, effects: effectsOf(normal.effects), parameters: normal.parameters.map((parameter) => ({ type: visit(parameter.type) })), result: visit(normal.result) });
      const named = normal.parameters.flatMap(({ name }, index) => name === undefined ? [] : [[name, index] as const]);
      if (named.length === 0) {return plain;}
      // A parameter names itself in the captures of the types after it.
      const depth = depthOf(plain);
      const renamed = (item: Type, before: number): Type => renamedCaptures(item, new Map(named.filter(([, index]) => index < before).map(([name, index]) => [name, binderAt(depth + index)])));
      return changed(plain, { parameters: plain.parameters.map(({ type: item }, index) => ({ type: renamed(item, index) })), result: renamed(plain.result, normal.parameters.length) });
    },
  };
  return visit(type);
};

// Whether two types are one type.
const sameType = (aliases: Aliases, left: Type, right: Type): boolean => left === right || canonical(aliases, left) === canonical(aliases, right);

// A value, or the value a computation returns, placed in the scopes `captures` join to; plain data holds no locality and stays as it is.
const atLocality = (aliases: Aliases, type: Type, captures: readonly Capture[]): Type => {
  if (captures.length === 0) {return type;}
  const normal = normalize(aliases, type);
  if (normal.kind === "return") {return changed(normal, { value: atLocality(aliases, normal.value, captures) });}
  const placed = captureValue(normal, captures, { aliases, expand: (child) => normalize(aliases, child) });
  // An alias that holds a locality keeps its name, so diagnostics still say List at {c}.
  if (type.kind !== "name" || sameType(aliases, placed, normal)) {return placed;}
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  return changed(type, { captures: distinctCaptures(aliases, [...type.captures ?? [], ...captures]) });
};

// A cap instance's identity: its cap name and its normalized type arguments, so Raise[String] and Raise[i64] are different effects.
// Effect sets, handler lookup, equivalence and capability variables all compare caps through this number.
// Locality is tracked apart from types, so a type argument's capture sets do not tell instances apart: PartialEq[List] and PartialEq[List at {c}] are one cap.
const capabilityIds = new WeakMap<Aliases, WeakMap<CapabilityInstance, number>>();

const capabilityId = (aliases: Aliases, instance: CapabilityInstance): number => {
  const known = capabilityIds.get(aliases) ?? new WeakMap<CapabilityInstance, number>();
  capabilityIds.set(aliases, known);
  const cached = known.get(instance);
  if (cached !== undefined) {return cached;}
  const id = structureId("capability", [instance.capability, ...(instance.args ?? []).map((argument) => numberOf(canonical(aliases, withoutCaptures(argument))))]);
  known.set(instance, id);
  return id;
};

// The name a cap instance's evidence goes by in the evidence records a backend emits: its cap name and its normalized
// Type arguments apart from their localities, spelled out, so two instances share a name exactly when capabilityId
// Gives them one number. Only names are emitted; the compiler compares instances by capabilityId.
const evidenceNames = new WeakMap<Aliases, WeakMap<CapabilityInstance, string>>();

const evidenceName = (aliases: Aliases, instance: CapabilityInstance): string => {
  const known = evidenceNames.get(aliases) ?? new WeakMap<CapabilityInstance, string>();
  evidenceNames.set(aliases, known);
  const cached = known.get(instance);
  if (cached !== undefined) {return cached;}
  const name = instanceKey(instance, (argument) => typeKey(aliases, withoutCaptures(argument)));
  known.set(instance, name);
  return name;
};

// An effect's identity: its name, if it has one, and its instance, so `{l: Log}` and `{Log}` are different effects.
const effectId = (aliases: Aliases, effect: EffectReference): number => structureId("effect", effect.name === undefined ? [capabilityId(aliases, effect)] : [effect.name, capabilityId(aliases, effect)]);

const sameEffect = (aliases: Aliases, source: EffectReference, target: EffectReference): boolean => effectId(aliases, source) === effectId(aliases, target);

const instantiate = (aliases: Aliases, type: Type, application: Application): Type => {
  const { typeArguments, loc } = application;
  const normalized = normalize(aliases, type);
  if (normalized.kind !== "forall") {
    if (typeArguments.length > 0) {fail(loc, "type arguments were supplied to a non-polymorphic function");}
    return normalized;
  }
  if (normalized.parameters.length !== typeArguments.length) {fail(loc, `function expects ${normalized.parameters.length} type argument(s), found ${typeArguments.length}`);}
  return substitute(normalized.body, new Map(normalized.parameters.map((parameter, index) => [parameter.name, element(typeArguments, index, loc)])));
};

const computationKinds: Readonly<ReadonlySet<Type["kind"]>> = new Set(["return", "function", "forall", "handler", "bundle"]);
const isComputation = (aliases: Aliases, type: Type): boolean => computationKinds.has(normalize(aliases, type).kind);

// The binder a capture names, by its number: its name, with its type arguments apart from their localities for a
// Cap-name variable, as a cap instance is numbered, so an alias names the variable of the type it stands for.
const captureIds = new WeakMap<Aliases, WeakMap<Capture, number>>();
const captureId = (aliases: Aliases, capture: Capture): number => {
  if (capture.kind === "scope") {return structureId("scope", [capture.scope]);}
  const known = captureIds.get(aliases) ?? new WeakMap<Capture, number>();
  captureIds.set(aliases, known);
  const cached = known.get(capture);
  if (cached !== undefined) {return cached;}
  const id = structureId("capability", [capture.name, ...(capture.args ?? []).map((argument) => numberOf(canonical(aliases, withoutCaptures(argument))))]);
  known.set(capture, id);
  return id;
};

const hasCapture = (aliases: Aliases, captures: readonly Capture[], capture: Capture): boolean => captures.some((candidate) => captureId(aliases, candidate) === captureId(aliases, capture));

// The captures without repeats, each at its first place.
const distinctCaptures = (aliases: Aliases, captures: readonly Capture[]): readonly Capture[] => {
  const ids = captures.map((capture) => captureId(aliases, capture));
  return captures.filter((_capture, index) => ids.indexOf(ids[index] ?? -1) === index);
};

// Whether every capture of the source is one of the target.
const capturesAssignable = (aliases: Aliases, source: readonly Capture[], target: readonly Capture[]): boolean => source.every((capture) => hasCapture(aliases, target, capture));

export { atLocality, canonical, capabilityId, captureId, capturesAssignable, distinctCaptures, effectId, evidenceName, expands, hasCapture, inCapabilityOrder, instantiate, isComputation, noAliases, normalize, sameEffect, sameType };

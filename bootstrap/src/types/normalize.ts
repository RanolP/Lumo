import type { CapabilityInstance, Capture, Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import { capturedInstance, dispatch } from "#src/syntax.ts";
import { element, fail } from "#src/diagnostic.ts";
import { mapChildTypes, substitute } from "#src/types/substitute.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { structureId } from "#src/types/interning.ts";

// The type arguments a use site supplies to a polymorphic function, and where it supplies them.
interface Application {
  readonly typeArguments: readonly Type[];
  readonly loc: Loc;
}

type Visit = (type: Type) => Type;

// The binders around a point of a type by the numbers keying gave them: type variables, and function type parameters.
interface Bound { readonly types: Readonly<ReadonlyMap<string, number>>; readonly values: Readonly<ReadonlyMap<string, number>> }

// One step of keying a type: binders get the next number, so alpha-equivalent types share a key.
interface Keying {
  readonly bound: Bound;
  readonly visit: (type: Type, bound: Bound) => string;
  readonly fresh: () => number;
}

type KeyArgument = (type: Type) => string;

// Deeper alias expansion is taken as a cycle through aliases.
const maxAliasDepth = 64;

const noAliases: Aliases = new Map();

const instanceKey = (instance: CapabilityInstance, keyArgument: KeyArgument): string => {
  const args = instance.args ?? [];
  // JSON keeps each argument's key one unit, so a comma inside a tag argument cannot shift the boundary between arguments.
  return args.length === 0 ? instance.capability : `${instance.capability}${JSON.stringify(args.map((argument) => keyArgument(argument)))}`;
};

const referenceKey = (effect: EffectReference, keyArgument: KeyArgument): string => `${effect.name ?? ""}:${instanceKey(effect, keyArgument)}`;

// An effect set is a set: the key ignores order and repeats.
const effectSetKey = (effects: readonly EffectReference[], keyArgument: KeyArgument): string => `{${[...new Set(effects.map((effect) => referenceKey(effect, keyArgument)))].toSorted().join(",")}}`;

// Types are immutable, so the functions below that build a type from a type remember what they built for each type
// Object, and comparing the same types again finds the same objects, whose numbers typeId remembers in turn.
const capturesRemoved = new WeakMap<Type, Type>();

// The type with every capture set emptied, to compare two types apart from their localities.
const withoutCaptures = (type: Type): Type => {
  const known = capturesRemoved.get(type);
  if (known !== undefined) {return known;}
  const inner = mapChildTypes(type, (child) => withoutCaptures(child));
  let removed: Type = inner;
  if (inner.kind === "thunk" || inner.kind === "handler") {removed = { ...inner, captures: [] };} else if ("captures" in inner && inner.captures !== undefined) {removed = { ...inner, captures: undefined };}
  capturesRemoved.set(type, removed);
  return removed;
};

// A capture's key under the binders around it: a binder's number for a bound name, else the binder it names by its name
// And type arguments, apart from their localities, as a cap instance is keyed (instanceKey).
const captureKeyIn = (capture: Capture, bound: Bound, visit: (type: Type, bound: Bound) => string): string => {
  if (capture.kind === "scope") {return `@${capture.scope}`;}
  return capture.args === undefined ? String(bound.values.get(capture.name) ?? capture.name) : instanceKey(capturedInstance(capture), (argument) => visit(withoutCaptures(argument), bound));
};

// A capture set is a set: the key ignores order and repeats.
const capturesKeyIn = (captures: readonly Capture[], bound: Bound, visit: (type: Type, bound: Bound) => string): string => JSON.stringify([...new Set(captures.map((capture) => captureKeyIn(capture, bound, visit)))].toSorted());

// A function type's parameters bind their names after them: `fn (v: T) -> return T at {v}` is the type for any `v`.
const functionKey = (type: Extract<Type, { readonly kind: "function" }>, { bound, visit, fresh }: Keying): string => {
  let { values } = bound;
  const parameters = type.parameters.map(({ name, type: item }) => {
    const key = visit(item, { ...bound, values });
    if (name !== undefined) {values = new Map([...values, [name, fresh()]]);}
    return key;
  });
  return `fn${type.aborts ? "!" : ""}${effectSetKey(type.effects, (item) => visit(withoutCaptures(item), bound))}(${parameters.join(",")})->${visit(type.result, { ...bound, values })}`;
};

const keying: Cases<Type, (step: Keying) => string> = {
  // A tag argument is keyed apart from its locality, as a cap argument's is: locality is tracked apart from types.
  tag: (type) => ({ bound, visit }) => `tag:${JSON.stringify(type.value)}${(type.args ?? []).length === 0 ? "" : `[${(type.args ?? []).map((item) => visit(withoutCaptures(item), bound)).join(",")}]`}`,
  name: (type) => ({ bound, visit }) => `name:${bound.types.get(type.name) ?? type.name}[${type.args.map((item) => visit(item, bound)).join(",")}]`,
  tuple: (type) => ({ bound, visit }) => `tuple(${type.items.map((item) => visit(item, bound)).join(",")})`,
  union: (type) => ({ bound, visit }) => `union(${type.items.map((item) => visit(item, bound)).join(",")})`,
  thunk: (type) => ({ bound, visit }) => `thunk${type.aborts && type.computation.kind === "return" ? "!" : ""}${effectSetKey(type.effects, (item) => visit(withoutCaptures(item), bound))}(${visit(type.computation, bound)})at${capturesKeyIn(type.captures, bound, visit)}`,
  return: (type) => ({ bound, visit }) => `return(${visit(type.value, bound)})`,
  function: (type) => (step) => functionKey(type, step),
  bundle: (type) => ({ bound, visit }) => `bundle(${type.entries.map(({ tag, type: entryType }) => `${tag}:${visit(entryType, bound)}`).join(",")})`,
  handler: (type) => ({ bound, visit }) => `handler[${visit(type.result, bound)}]${effectSetKey(type.effects, (item) => visit(withoutCaptures(item), bound))}for${type.capabilities.map((instance) => instanceKey(instance, (item) => visit(withoutCaptures(item), bound))).join(",")}at${capturesKeyIn(type.captures, bound, visit)}`,
  mu: (type) => ({ bound, visit, fresh }) => `mu.${visit(type.body, { ...bound, types: new Map([...bound.types, [type.name, fresh()]]) })}`,
  forall: (type) => ({ bound, visit, fresh }) => `forall${type.parameters.map((parameter) => parameter.kindAnnotation ?? "*").join(",")}.${visit(type.body, { ...bound, types: new Map([...bound.types, ...type.parameters.map(({ name }): [string, number] => [name, fresh()])]) })}`,
};

// Keys a type after `expand` resolves each alias it meets.
const typeKeyWith = (expand: Visit): KeyArgument => (type) => {
  let next = 0;
  const fresh = (): number => {
    next += 1;
    return next - 1;
  };
  const visit = (current: Type, bound: Bound): string => {
    const normal = expand(current);
    const key = dispatch(normal, keying)({ bound, visit, fresh });
    return `${key}captures${capturesKeyIn("captures" in normal ? normal.captures ?? [] : [], bound, visit)}`;
  };
  return visit(type, { types: new Map(), values: new Map() });
};

// Aggregate locality follows its held thunks when the aggregate is unpacked or unrolled.
const captureValue = (type: Type, captures: readonly Capture[], scene: { readonly aliases: Aliases; readonly expand: Visit }): Type => {
  const { aliases, expand } = scene;
  const normal = expand(type);
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  if (normal.kind === "thunk") {return { ...normal, captures: distinctCaptures(aliases, [...normal.captures, ...captures]) };}
  if (normal.kind === "tuple" || normal.kind === "union") {return { ...normal, items: normal.items.map((item) => captureValue(item, captures, scene)) };}
  // A recursive value is a heap cell, local wherever the aggregate holding it is.
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  if (normal.kind === "mu") {return { ...normal, captures: distinctCaptures(aliases, [...normal.captures ?? [], ...captures]), body: captureValue(normal.body, captures, scene) };}
  return normal;
};

const expandAlias = (aliases: Aliases, type: Extract<Type, { readonly kind: "name" }>, expand: Visit): Type => {
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map(alias.parameters.map((parameter, index) => [parameter.name, element(type.args, index, type.loc)]));
  const expanded = expand(substitute(alias.body, substitutions));
  if (type.captures === undefined) {return expanded;}
  if (expanded.kind === "name" || expanded.kind === "tag" || expanded.kind === "tuple" || expanded.kind === "union" || expanded.kind === "mu" || expanded.kind === "thunk" || expanded.kind === "handler") {
    return expand({ ...expanded, captures: type.captures });
  }
  return fail(type.loc, "a capture set on a value type requires it to hold a thunk");
};

const normalizeAt = (aliases: Aliases, type: Type, depth: number): Type => {
  if (depth > maxAliasDepth) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind === "tuple" || type.kind === "union") {
    return type.captures === undefined ? type : { ...type, items: type.items.map((item) => captureValue(item, type.captures ?? [], { aliases, expand: (child) => normalizeAt(aliases, child, 0) })) };
  }
  if (type.kind === "mu") {return type.captures === undefined ? type : { ...type, body: captureValue(type.body, type.captures, { aliases, expand: (child) => normalizeAt(aliases, child, 0) }) };}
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

// A type's identity as a number, for comparing types: typeId gives two types the same number exactly when typeKey gives
// Them the same key. The number stands for the key with each part's key replaced by the part's number, so a type whose
// Expansion repeats a large part, as a tag's arguments repeat its fields' types, costs that part once. A binder's number
// Is its depth among the binders around it, not the count of binders before it, so a part's number depends only on the
// Part and the binders around it, and is remembered for them.
// Numbers come from one table (types/interning.ts), whichever alias map normalized a type, so numbers from two alias maps
// Compare as their normalized structures do.

// The numbers of the parts of types normalized under each alias map, by the binders around each part.
const typeParts = new WeakMap<Aliases, WeakMap<Type, Map<string, number>>>();

const partsOf = (aliases: Aliases): WeakMap<Type, Map<string, number>> => {
  const known = typeParts.get(aliases) ?? new WeakMap<Type, Map<string, number>>();
  typeParts.set(aliases, known);
  return known;
};

const boundsKey = (bound: Bound): string => [...[...bound.types].map(([name, depth]: readonly [string, number]) => `${name}=${depth}`), ...[...bound.values].map(([name, depth]: readonly [string, number]) => `${name}:${depth}`)].join(",");

// The numbers for the binders a part opens: one past the deepest binder around it, and on.
const depthsFrom = (bound: Bound): (() => number) => {
  let depth = Math.max(-1, ...bound.types.values(), ...bound.values.values()) + 1;
  return () => {
    depth += 1;
    return depth - 1;
  };
};

const capturesKey = (normal: Type, bound: Bound, visit: (type: Type, bound: Bound) => string): string => `captures${capturesKeyIn("captures" in normal ? normal.captures ?? [] : [], bound, visit)}`;

const typeId = (aliases: Aliases, type: Type): number => {
  const parts = partsOf(aliases);
  const visit = (current: Type, bound: Bound): string => {
    const around = boundsKey(bound);
    const byBound = parts.get(current) ?? new Map<string, number>();
    parts.set(current, byBound);
    const seen = byBound.get(around);
    if (seen !== undefined) {return String(seen);}
    const normal = normalize(aliases, current);
    const id = structureId("type", [`${dispatch(normal, keying)({ bound, visit, fresh: depthsFrom(bound) })}${capturesKey(normal, bound, visit)}`]);
    byBound.set(around, id);
    return String(id);
  };
  return Number(visit(type, { types: new Map(), values: new Map() }));
};

// Whether two types are one type, as typeKey compares them.
const sameType = (aliases: Aliases, left: Type, right: Type): boolean => left === right || typeId(aliases, left) === typeId(aliases, right);

// A value, or the value a computation returns, placed in the scopes `captures` join to; plain data holds no locality and stays as it is.
const atLocality = (aliases: Aliases, type: Type, captures: readonly Capture[]): Type => {
  if (captures.length === 0) {return type;}
  const normal = normalize(aliases, type);
  if (normal.kind === "return") {return { ...normal, value: atLocality(aliases, normal.value, captures) };}
  const placed = captureValue(normal, captures, { aliases, expand: (child) => normalize(aliases, child) });
  // An alias that holds a locality keeps its name, so diagnostics still say List at {c}.
  if (type.kind !== "name" || sameType(aliases, placed, normal)) {return placed;}
  // eslint-disable-next-line no-use-before-define -- a capture is keyed by its type arguments, which normalize
  return { ...type, captures: distinctCaptures(aliases, [...type.captures ?? [], ...captures]) };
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
  const id = structureId("capability", [instance.capability, ...(instance.args ?? []).map((argument) => typeId(aliases, withoutCaptures(argument)))]);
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
  const id = structureId("capability", [capture.name, ...(capture.args ?? []).map((argument) => typeId(aliases, withoutCaptures(argument)))]);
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

export { atLocality, capabilityId, captureId, capturesAssignable, distinctCaptures, effectId, evidenceName, hasCapture, inCapabilityOrder, instantiate, isComputation, noAliases, normalize, sameEffect, sameType, typeId, withoutCaptures };

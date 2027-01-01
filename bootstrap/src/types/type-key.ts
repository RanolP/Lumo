// A type spelled out, the same for every spelling of one type. Only names a backend emits are made of it; the compiler
// Compares types by their canonical forms (types/normalize.ts).
import type { CapabilityInstance, Capture, Cases, EffectReference, Type } from "#src/syntax.ts";
import { capturedInstance, changed, dispatch } from "#src/syntax.ts";
import { mapChildTypes } from "#src/types/substitute.ts";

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

const instanceKey = (instance: CapabilityInstance, keyArgument: KeyArgument): string => {
  const args = instance.args ?? [];
  // JSON keeps each argument's key one unit, so a comma inside a tag argument cannot shift the boundary between arguments.
  return args.length === 0 ? instance.capability : `${instance.capability}${JSON.stringify(args.map((argument) => keyArgument(argument)))}`;
};

const referenceKey = (effect: EffectReference, keyArgument: KeyArgument): string => `${effect.name ?? ""}:${instanceKey(effect, keyArgument)}`;

// An effect set is a set: the key ignores order and repeats.
const effectSetKey = (effects: readonly EffectReference[], keyArgument: KeyArgument): string => `{${[...new Set(effects.map((effect) => referenceKey(effect, keyArgument)))].toSorted().join(",")}}`;

// Types are immutable, so what is built of a type is remembered for it.
const capturesRemoved = new WeakMap<Type, Type>();

// The type with every capture set emptied, to compare two types apart from their localities.
const withoutCaptures = (type: Type): Type => {
  const known = capturesRemoved.get(type);
  if (known !== undefined) {return known;}
  const inner = mapChildTypes(type, (child) => withoutCaptures(child));
  let removed = inner;
  if (inner.kind === "thunk" || inner.kind === "handler") {removed = changed(inner, { captures: [] });} else if ("captures" in inner) {removed = changed(inner, { captures: undefined });}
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

export { instanceKey, typeKeyWith, withoutCaptures };

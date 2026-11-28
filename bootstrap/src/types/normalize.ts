import type { CapabilityInstance, Cases, EffectReference, Loc, Type } from "#src/syntax.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { dispatch } from "#src/syntax.ts";
import { substitute } from "#src/types/substitute.ts";

// The type arguments a use site supplies to a polymorphic function, and where it supplies them.
interface Application {
  readonly typeArguments: readonly Type[];
  readonly loc: Loc;
}

type Visit = (type: Type) => Type;

type Bound = Readonly<ReadonlyMap<string, number>>;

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

const keying: Cases<Type, (step: Keying) => string> = {
  tag: (type) => () => `tag:${JSON.stringify(type.value)}`,
  name: (type) => ({ bound, visit }) => `name:${bound.get(type.name) ?? type.name}[${type.args.map((item) => visit(item, bound)).join(",")}]`,
  tuple: (type) => ({ bound, visit }) => `tuple(${type.items.map((item) => visit(item, bound)).join(",")})`,
  union: (type) => ({ bound, visit }) => `union(${type.items.map((item) => visit(item, bound)).join(",")})`,
  thunk: (type) => ({ bound, visit }) => `thunk${type.aborts && type.computation.kind === "return" ? "!" : ""}${effectSetKey(type.effects, (item) => visit(item, bound))}(${visit(type.computation, bound)})at{${type.captures.join(",")}}`,
  return: (type) => ({ bound, visit }) => `return(${visit(type.value, bound)})`,
  function: (type) => ({ bound, visit }) => `fn${type.aborts ? "!" : ""}${effectSetKey(type.effects, (item) => visit(item, bound))}(${type.parameters.map((item) => visit(item, bound)).join(",")})->${visit(type.result, bound)}`,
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

const normalize = (aliases: Aliases, type: Type, depth = 0): Type => {
  if (depth > maxAliasDepth) {fail(type.loc, "type alias expansion is too deep");}
  if (type.kind !== "name") {return type;}
  const alias = aliases.get(type.name);
  if (alias === undefined) {return type;}
  const substitutions = new Map(alias.parameters.map((parameter, index) => [parameter.name, element(type.args, index, type.loc)]));
  return normalize(aliases, substitute(alias.body, substitutions), depth + 1);
};

// A handler value's bundles follow this order, so a destructuring finds a cap by its instance whatever order the handler's type lists them in; same-named instances keep their written order.
const inCapabilityOrder = <Instance extends CapabilityInstance>(instances: readonly Instance[]): readonly Instance[] => instances.toSorted((left, right) => left.capability < right.capability ? -1 : Number(left.capability > right.capability));

const typeKey = (aliases: Aliases, type: Type): string => typeKeyWith((item) => normalize(aliases, item))(type);

// A cap instance's identity: its cap name and its normalized type arguments, so Raise[String] and Raise[Int] are different effects.
// Effect sets, handler lookup, equivalence and the runtime capability slots all compare caps through this key.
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

export { capabilityKey, effectIdentity, effectKey, inCapabilityOrder, instantiate, isComputation, normalize, sameEffect, typeKey };

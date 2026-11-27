import type { CapabilityInstance, Cases, Loc, Type } from "#src/syntax.ts";
import { capabilityKey, normalize, typeKey } from "#src/types/normalize.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Aliases } from "#src/types/declarations.ts";
import { describe } from "#src/types/describe.ts";
import { dispatch } from "#src/syntax.ts";
import { effectsAssignable } from "#src/effects/reference.ts";

type NonUnion = Exclude<Type, { readonly kind: "union" }>;

// Assignability under the program's aliases, handed to each kind's rule so the rules can recurse.
interface Relation {
  readonly aliases: Aliases;
  readonly assignable: (source: Type, target: Type) => boolean;
}

// A type found at a source location, checked against what the location expects.
interface Found {
  readonly type: Type;
  readonly loc: Loc;
}

const bothWays = (relation: Relation, left: Type, right: Type): boolean => relation.assignable(left, right) && relation.assignable(right, left);

// A tag literal also inhabits the primitive its spelling fits.
const literalWidens = (value: string, target: Type): boolean => {
  if (target.kind !== "name") {return false;}
  if (target.name === "Int") {return /^\d+$/u.test(value);}
  // STAND-IN: String semantics undecided (may become &str-like).
  return target.name === "String";
};

// Two handler types implement the same cap instances, in any order.
const sameInstances = (aliases: Aliases, source: readonly CapabilityInstance[], target: readonly CapabilityInstance[]): boolean => {
  const sourceKeys = new Set(source.map((instance) => capabilityKey(aliases, instance)));
  const targetKeys = new Set(target.map((instance) => capabilityKey(aliases, instance)));
  return sourceKeys.size === targetKeys.size && [...sourceKeys].every((key) => targetKeys.has(key));
};

// Each handler sees a source of its kind and a target of any kind, both normalized.
const assigning: Cases<NonUnion, (target: Type, relation: Relation) => boolean> = {
  tag: (source) => (target) => target.kind === "tag" ? source.value === target.value : literalWidens(source.value, target),
  name: (source) => (target, relation) => target.kind === "name" && source.name === target.name && source.args.length === target.args.length
    && source.args.every((argument, index) => bothWays(relation, argument, element(target.args, index, source.loc))),
  tuple: (source) => (target, relation) => target.kind === "tuple" && source.items.length === target.items.length
    && source.items.every((item, index) => relation.assignable(item, element(target.items, index, source.loc))),
  mu: (source) => (target, relation) => target.kind === "mu" && typeKey(relation.aliases, source) === typeKey(relation.aliases, target),
  thunk: (source) => (target, relation) => target.kind === "thunk" && effectsAssignable(relation.aliases, source.effects, target.effects)
    && relation.assignable(source.computation, target.computation)
    && source.captures.length === target.captures.length
    && source.captures.every((capture) => target.captures.includes(capture)),
  return: (source) => (target, relation) => target.kind === "return" && relation.assignable(source.value, target.value),
  function: (source) => (target, relation) => target.kind === "function" && source.parameters.length === target.parameters.length
    && effectsAssignable(relation.aliases, source.effects, target.effects)
    && source.parameters.every((parameter, index) => bothWays(relation, parameter, element(target.parameters, index, source.loc)))
    && relation.assignable(source.result, target.result),
  forall: (source) => (target, relation) => target.kind === "forall" && typeKey(relation.aliases, source) === typeKey(relation.aliases, target),
  bundle: (source) => (target, relation) => target.kind === "bundle" && target.entries.every((entry) => {
    const found = source.entries.find(({ tag }) => tag === entry.tag);
    return found !== undefined && relation.assignable(found.type, entry.type);
  }),
  handler: (source) => (target, relation) => target.kind === "handler" && bothWays(relation, source.result, target.result)
    && effectsAssignable(relation.aliases, source.effects, target.effects)
    && sameInstances(relation.aliases, source.capabilities, target.capabilities)
    && source.captures.length === target.captures.length
    && source.captures.every((capture) => target.captures.includes(capture)),
};

const assignable = (aliases: Aliases, sourceType: Type, targetType: Type): boolean => {
  const source = normalize(aliases, sourceType);
  const target = normalize(aliases, targetType);
  if (source.kind === "name" && source.name === "$never") {return true;}
  if (source.kind === "union") {return source.items.every((item) => assignable(aliases, item, target));}
  if (target.kind === "union") {return target.items.some((item) => assignable(aliases, source, item));}
  return dispatch(source, assigning)(target, { aliases, assignable: (left, right) => assignable(aliases, left, right) });
};

const operationAssignable = (aliases: Aliases, source: Extract<Type, { kind: "function" }>, target: Extract<Type, { kind: "function" }>): boolean => source.parameters.length === target.parameters.length
  && source.parameters.every((parameter, index) => bothWays({ aliases, assignable: (left, right) => assignable(aliases, left, right) }, parameter, element(target.parameters, index, source.loc)))
  && assignable(aliases, source.result, target.result);

const requireAssignable = (aliases: Aliases, found: Found, target: Type): void => {
  if (!assignable(aliases, found.type, target)) {fail(found.loc, `type mismatch: expected ${describe(target)}, found ${describe(found.type)}`);}
};

export { effectKey, typeKey } from "#src/types/normalize.ts";
export { assignable, operationAssignable, requireAssignable };

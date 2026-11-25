import type { EffectReference, Loc, Type } from "#src/syntax.ts";
import { element, fail } from "#src/diagnostic.ts";
import type { Alias } from "#src/types/declarations.ts";
import { describe } from "#src/types/describe.ts";
import { effectsAssignable } from "#src/effects/reference.ts";
import { normalize } from "#src/types/normalize.ts";

// An effect set is a set: the key ignores order and repeats.
export const effectKey = (effects: readonly EffectReference[]): string => `{${[...new Set(effects.map((effect) => effect.kind === "row" ? `..${effect.row}` : `${effect.name ?? ""}:${effect.capability}`))].toSorted().join(",")}}`;

export const typeKey = (aliases: ReadonlyMap<string, Alias>, type: Type): string => {
  let next = 0;
  const visit = (current: Type, bound: ReadonlyMap<string, number>): string => {
    current = normalize(aliases, current);
    if (current.kind === "tag") {return `tag:${current.value}`;}
    if (current.kind === "name") {return `name:${bound.get(current.name) ?? current.name}[${current.args.map((item) => visit(item, bound)).join(",")}]`;}
    if (current.kind === "tuple" || current.kind === "union") {return `${current.kind}(${current.items.map((item) => visit(item, bound)).join(",")})`;}
    if (current.kind === "thunk") {return `thunk${effectKey(current.effects)}(${visit(current.computation, bound)})at{${current.captures.join(",")}}`;}
    if (current.kind === "return") {return `return(${visit(current.value, bound)})`;}
    if (current.kind === "function") {return `fn${effectKey(current.effects)}(${current.parameters.map((item) => visit(item, bound)).join(",")})->${visit(current.result, bound)}`;}
    if (current.kind === "bundle") {return `bundle(${current.entries.map(({ tag, type: entryType }) => `${tag}:${visit(entryType, bound)}`).join(",")})`;}
    if (current.kind === "handler") {return `handler[${visit(current.result, bound)}]${effectKey(current.effects)}for${current.capabilities.join(",")}at{${current.captures.join(",")}}`;}
    const nested = new Map(bound);
    if (current.kind === "mu") {
      nested.set(current.name, next++);
      return `mu.${visit(current.body, nested)}`;
    }
    for (const parameter of current.parameters) {nested.set(parameter.name, next++);}
    return `forall${current.parameters.length}.${visit(current.body, nested)}`;
  };
  return visit(type, new Map());
};

export const assignable = (aliases: ReadonlyMap<string, Alias>, sourceType: Type, targetType: Type): boolean => {
  const source = normalize(aliases, sourceType);
  const target = normalize(aliases, targetType);
  if (source.kind === "name" && source.name === "$never") {return true;}
  if (source.kind === "union") {return source.items.every((item) => assignable(aliases, item, target));}
  if (target.kind === "union") {return target.items.some((item) => assignable(aliases, source, item));}
  if (source.kind === "tag" && target.kind === "name" && target.name === "Int") {return /^\d+$/u.test(source.value);}
  // STAND-IN: String semantics undecided (may become &str-like).
  if (source.kind === "tag" && target.kind === "name" && target.name === "String") {return true;}
  if (source.kind !== target.kind) {return false;}
  switch (source.kind) {
    case "tag": { return source.value === (target as typeof source).value;
    }
    case "name": {
      const other = target as typeof source;
      return source.name === other.name && source.args.length === other.args.length
        && source.args.every((argument, index) => {
          const otherArgument = element(other.args, index, source.loc);
          return assignable(aliases, argument, otherArgument) && assignable(aliases, otherArgument, argument);
        });
    }
    case "tuple": {
      const other = target as typeof source;
      return source.items.length === other.items.length
        && source.items.every((item, index) => assignable(aliases, item, element(other.items, index, source.loc)));
    }
    case "mu": { return typeKey(aliases, source) === typeKey(aliases, target);
    }
    case "thunk": {
      const other = target as typeof source;
      return effectsAssignable(source.effects, other.effects)
        && assignable(aliases, source.computation, other.computation)
        && source.captures.length === other.captures.length
        && source.captures.every((capture) => other.captures.includes(capture));
    }
    case "return": { return assignable(aliases, source.value, (target as typeof source).value);
    }
    case "function": {
      const other = target as typeof source;
      return source.parameters.length === other.parameters.length
        && effectsAssignable(source.effects, other.effects)
        && source.parameters.every((parameter, index) => {
          const otherParameter = element(other.parameters, index, source.loc);
          return assignable(aliases, parameter, otherParameter) && assignable(aliases, otherParameter, parameter);
        })
        && assignable(aliases, source.result, other.result);
    }
    case "forall": { return typeKey(aliases, source) === typeKey(aliases, target);
    }
    case "bundle": {
      const other = target as typeof source;
      return other.entries.every((entry) => {
        const found = source.entries.find(({ tag }) => tag === entry.tag);
        return found !== undefined && assignable(aliases, found.type, entry.type);
      });
    }
    case "handler": {
      const other = target as typeof source;
      return assignable(aliases, source.result, other.result)
        && assignable(aliases, other.result, source.result)
        && effectsAssignable(source.effects, other.effects)
        && source.capabilities.length === other.capabilities.length
        && source.capabilities.every((capability) => other.capabilities.includes(capability))
        && source.captures.length === other.captures.length
        && source.captures.every((capture) => other.captures.includes(capture));
    }
  }
};

export const operationAssignable = (aliases: ReadonlyMap<string, Alias>, source: Extract<Type, { kind: "function" }>, target: Extract<Type, { kind: "function" }>): boolean => source.parameters.length === target.parameters.length
  && source.parameters.every((parameter, index) => {
    const other = element(target.parameters, index, source.loc);
    return assignable(aliases, parameter, other) && assignable(aliases, other, parameter);
  })
  && assignable(aliases, source.result, target.result);

export const requireAssignable = (aliases: ReadonlyMap<string, Alias>, source: Type, target: Type, loc: Loc): void => {
  if (!assignable(aliases, source, target)) {fail(loc, `type mismatch: expected ${describe(aliases, target)}, found ${describe(aliases, source)}`);}
};

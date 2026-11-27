import type { Cases, EffectReference, Type } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

type Describe = (type: Type) => string;

const describeEffect = (effect: EffectReference): string => {
  if (effect.kind === "row") {return `..${effect.row}`;}
  return effect.name === undefined ? effect.capability : `${effect.name}: ${effect.capability}`;
};

const describeEffects = (effects: readonly EffectReference[]): string => effects.length === 0 ? "" : `{${effects.map((effect) => describeEffect(effect)).join(", ")}} `;

const describeCaptures = (captures: readonly string[]): string => captures.length === 0 ? "" : ` at {${captures.join(", ")}}`;

const describing: Cases<Type, (visit: Describe) => string> = {
  tag: (type) => () => `\`${type.value}\``,
  name: (type) => (visit) => type.name + (type.args.length === 0 ? "" : `[${type.args.map(visit).join(", ")}]`) + (type.effectArgs === undefined ? "" : `{${describeEffects(type.effectArgs).trimEnd().slice(1, -1)}}`),
  tuple: (type) => (visit) => `(${type.items.map(visit).join(", ")})`,
  union: (type) => (visit) => type.items.map(visit).join(" | "),
  mu: (type) => (visit) => `mu ${type.name}. ${visit(type.body)}`,
  thunk: (type) => (visit) => `thunk ${describeEffects(type.effects)}${visit(type.computation)}${describeCaptures(type.captures)}`,
  return: (type) => (visit) => `return ${visit(type.value)}`,
  function: (type) => (visit) => `${describeEffects(type.effects)}(${type.parameters.map(visit).join(", ")}) -> ${visit(type.result)}`,
  forall: (type) => (visit) => `forall ${type.parameters.map(({ name }) => name).join(", ")}. ${visit(type.body)}`,
  bundle: (type) => (visit) => `bundle { ${type.entries.map(({ tag, type: entryType }) => `\`${tag}\`: ${visit(entryType)}`).join(", ")} }`,
  handler: (type) => (visit) => `handler[${visit(type.result)}] ${describeEffects(type.effects)}for ${type.capabilities.join(", ")}${describeCaptures(type.captures)}`,
};

// Prints a type as written, keeping alias names such as `Cb{Log}`, so `thunk F` and its expansion read differently in errors.
const describe = (type: Type): string => dispatch(type, describing)(describe);

export { describe, describeEffects };

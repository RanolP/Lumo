import type { CapabilityInstance, Cases, EffectReference, Type } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

type Describe = (type: Type) => string;

const describeInstance = (instance: CapabilityInstance, visit: Describe): string => instance.args === undefined ? instance.capability : `${instance.capability}[${instance.args.map(visit).join(", ")}]`;

const describeEffect = (effect: EffectReference, visit: Describe): string => {
  if (effect.kind === "row") {return `..${effect.row}`;}
  return effect.name === undefined ? describeInstance(effect, visit) : `${effect.name}: ${describeInstance(effect, visit)}`;
};

const describeEffects = (effects: readonly EffectReference[], visit: Describe): string => effects.length === 0 ? "" : `{${effects.map((effect) => describeEffect(effect, visit)).join(", ")}} `;

const describeCaptures = (captures: readonly string[]): string => captures.length === 0 ? "" : ` at {${captures.join(", ")}}`;

const describing: Cases<Type, (visit: Describe) => string> = {
  tag: (type) => () => `\`${type.value}\``,
  name: (type) => (visit) => type.name + (type.args.length === 0 ? "" : `[${type.args.map(visit).join(", ")}]`) + describeEffects(type.effectArgs ?? [], visit).trimEnd(),
  tuple: (type) => (visit) => `(${type.items.map(visit).join(", ")})`,
  union: (type) => (visit) => type.items.map(visit).join(" | "),
  mu: (type) => (visit) => `mu ${type.name}. ${visit(type.body)}`,
  thunk: (type) => (visit) => `thunk ${describeEffects(type.effects, visit)}${visit(type.computation)}${describeCaptures(type.captures)}`,
  return: (type) => (visit) => `return ${visit(type.value)}`,
  function: (type) => (visit) => `${describeEffects(type.effects, visit)}(${type.parameters.map(visit).join(", ")}) -> ${visit(type.result)}`,
  forall: (type) => (visit) => `forall ${type.parameters.map(({ name }) => name).join(", ")}. ${visit(type.body)}`,
  bundle: (type) => (visit) => `bundle { ${type.entries.map(({ tag, type: entryType }) => `\`${tag}\`: ${visit(entryType)}`).join(", ")} }`,
  handler: (type) => (visit) => `handler[${visit(type.result)}] ${describeEffects(type.effects, visit)}for ${type.capabilities.map((instance) => describeInstance(instance, visit)).join(", ")}${describeCaptures(type.captures)}`,
};

// Prints a type as written, keeping alias names such as `Cb{Log}`, so `thunk F` and its expansion read differently in errors.
const describe = (type: Type): string => dispatch(type, describing)(describe);

// Prints a cap instance as written, such as `Raise[String]`.
const describeCapability = (instance: CapabilityInstance): string => describeInstance(instance, describe);

export { describe, describeCapability };

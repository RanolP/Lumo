import type { CapabilityInstance, Capture, Cases, EffectReference, Type } from "#src/syntax.ts";
import { dispatch } from "#src/syntax.ts";

type Describe = (type: Type) => string;

const describeInstance = (instance: CapabilityInstance, visit: Describe): string => instance.args === undefined ? instance.capability : `${instance.capability}[${instance.args.map(visit).join(", ")}]`;

const describeEffect = (effect: EffectReference, visit: Describe): string => effect.name === undefined ? describeInstance(effect, visit) : `${effect.name}: ${describeInstance(effect, visit)}`;

const describeEffects = (effects: readonly EffectReference[], visit: Describe): string => effects.length === 0 ? "" : `{${effects.map((effect) => describeEffect(effect, visit)).join(", ")}} `;

// A scope the checker opens has no name a program could write; it is shown by its number.
const describeCaptureWith = (capture: Capture, visit: Describe): string => {
  if (capture.kind === "scope") {return `@${capture.scope}`;}
  return capture.args === undefined ? capture.name : `${capture.name}[${capture.args.map(visit).join(", ")}]`;
};

const describeCaptures = (captures: readonly Capture[], visit: Describe): string => captures.length === 0 ? "" : ` at {${captures.map((capture) => describeCaptureWith(capture, visit)).join(", ")}}`;

const describing: Cases<Type, (visit: Describe) => string> = {
  tag: (type) => (visit) => `\`${type.value}\`${(type.args ?? []).length === 0 ? "" : `[${(type.args ?? []).map((item) => visit(item)).join(", ")}]`}${describeCaptures(type.captures ?? [], visit)}`,
  name: (type) => (visit) => `${type.name}${type.args.length === 0 ? "" : `[${type.args.map(visit).join(", ")}]`}${describeCaptures(type.captures ?? [], visit)}`,
  tuple: (type) => (visit) => `(${type.items.map(visit).join(", ")})${describeCaptures(type.captures ?? [], visit)}`,
  union: (type) => (visit) => `${type.items.map(visit).join(" | ")}${describeCaptures(type.captures ?? [], visit)}`,
  mu: (type) => (visit) => `mu ${type.name}. ${visit(type.body)}${describeCaptures(type.captures ?? [], visit)}`,
  thunk: (type) => (visit) => `thunk${type.aborts && type.computation.kind === "return" ? "!" : ""} ${describeEffects(type.effects, visit)}${visit(type.computation)}${describeCaptures(type.captures, visit)}`,
  return: (type) => (visit) => `return ${visit(type.value)}`,
  function: (type) => (visit) => `fn${type.aborts ? "!" : ""} ${describeEffects(type.effects, visit)}(${type.parameters.map((parameter) => `${parameter.name === undefined ? "" : `${parameter.name}: `}${visit(parameter.type)}`).join(", ")}) -> ${visit(type.result)}`,
  forall: (type) => (visit) => `forall ${type.parameters.map(({ name, kindAnnotation }) => kindAnnotation === undefined ? name : `${name}: ${kindAnnotation}`).join(", ")}. ${visit(type.body)}`,
  bundle: (type) => (visit) => `bundle { ${type.entries.map(({ tag, type: entryType }) => `\`${tag}\`: ${visit(entryType)}`).join(", ")} }`,
  handler: (type) => (visit) => `handler[${visit(type.result)}] ${describeEffects(type.effects, visit)}for ${type.capabilities.map((instance) => describeInstance(instance, visit)).join(", ")}${describeCaptures(type.captures, visit)}`,
};

// Prints a type as written, keeping alias names such as `Cb{Log}`, so `thunk F` and its expansion read differently in errors.
const describe = (type: Type): string => dispatch(type, describing)(describe);

// Prints a cap instance as written, such as `Raise[String]`.
const describeCapability = (instance: CapabilityInstance): string => describeInstance(instance, describe);

// Prints a capture as written, such as `log` or `Raise[String]`.
const describeCapture = (capture: Capture): string => describeCaptureWith(capture, describe);

export { describe, describeCapability, describeCapture };

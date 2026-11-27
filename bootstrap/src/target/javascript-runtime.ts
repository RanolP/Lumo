import type { EffectReference, Pattern } from "#src/syntax.ts";

// How emitted JavaScript represents LTIR's runtime structures: pattern tests on values, the capability view an operation receives, and the catch that ends a with on its own abort.

// The token a with's handler was installed under, and the name its catch clause binds.
interface AbortCatch { readonly token: string; readonly caught: string }

const capabilityNames = (effects: readonly EffectReference[]): string[] => effects.flatMap((effect) => effect.kind === "capability" && effect.name !== undefined ? [effect.name] : []);

// An operation open in the row sees every capability; otherwise it sees only the capabilities its effects name.
const operationCapabilities = (effects: readonly EffectReference[], capabilities: string): string => {
  if (effects.some((effect) => effect.kind === "row")) {return capabilities;}
  const names = effects.flatMap((effect) => effect.kind === "capability" && effect.name === undefined ? [effect.capability] : []);
  return `() => Object.fromEntries([${names.map((name) => `[${JSON.stringify(name)}, (${capabilities}())[${JSON.stringify(name)}]]`).join(", ")}])`;
};

const patternCondition = (pattern: Pattern, value: string): string => {
  if (pattern.kind === "capturePattern") {return "true";}
  if (pattern.kind === "tagPattern") {return `${value} === ${JSON.stringify(pattern.value)}`;}
  return `Array.isArray(${value}) && ${value}.length === ${pattern.items.length}${pattern.items.map((item, index) => ` && (${patternCondition(item, `${value}[${index}]`)})`).join("")}`;
};

const handlerCatch = (parts: AbortCatch): string => `catch (${parts.caught}) { if (${parts.caught} && ${parts.caught}.$ltir === ${parts.token}) return ${parts.caught}.value; throw ${parts.caught}; }`;

export { capabilityNames, handlerCatch, operationCapabilities, patternCondition };
export type { AbortCatch };

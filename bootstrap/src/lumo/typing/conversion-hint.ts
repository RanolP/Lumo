import type { CapabilityType, ImplDefinition } from "#src/lumo/typing/types.ts";
import { inputs } from "#src/lumo/typing/associated.ts";
import { isFloatName } from "#src/types/floats.ts";
import { typeName } from "#src/lumo/typing/types.ts";

// What each conversion of core that may change the value or fail does, by its cap.
const others: ReadonlyMap<string, (target: string) => string> = new Map([
  ["FromNearest", (target: string): string => `${target}.from_nearest rounds`],
  ["TryFrom", (target: string): string => `${target}.try_from raises when ${target} does not have the value`],
]);

/**
 * What a program that asks for a From no impl gives may write instead, as the end of the error.
 * @param {CapabilityType} instance The instance no impl implements.
 * @param {readonly ImplDefinition[]} impls The visible impls.
 * @returns {string} The other conversions between its types, or nothing.
 */
const conversionHint = (instance: CapabilityType, impls: readonly ImplDefinition[]): string => {
  if (instance.definition.name !== "From") { return ""; }
  const [target, source] = inputs(instance).map((type) => typeName(type));
  const found = [...others].flatMap(([cap, tell]: readonly [string, (target: string) => string]) => impls.some((impl) => impl.instance.definition.name === cap && inputs(impl.instance).map((type) => typeName(type)).join(" ") === `${target} ${source}`) ? [tell(target)] : []);
  // A real literal is an f64 where its place fixes no type, so the f64 here may be one written for the target.
  const literal = found.length > 0 && isFloatName(target) && source === "f64" ? [`a literal of ${target} is written with its suffix, 0.1${target}`] : [];
  return [...found, ...literal].map((text) => `; ${text}`).join("");
};

export { conversionHint };

import { bitsInteger, defaultFloat, isFloatName } from "#src/types/floats.ts";
import { isIntegerName } from "#src/types/integers.ts";

// The number types a tree names: a Lumo module, an LMIR program or a LIPIR program, or any part of one. A type names
// One as a name, a literal as its suffix or its type, and a call such as `u3.parse(text)` as its head identifier.

const typeKinds: ReadonlySet<unknown> = new Set(["nameType", "int", "float", "identifier"]);
// The number type one object of the tree names, if it names one; a real literal without a suffix names the default float.
const ownName = (field: (key: string) => unknown): string | undefined => {
  const kind = field("kind");
  const typed = typeKinds.has(kind) || (kind === "name" && Array.isArray(field("args")));
  const name = typed ? field("name") ?? field("type") : field("suffix");
  if (kind === "real" && name === "") { return defaultFloat; }
  return typeof name === "string" && (isIntegerName(name) || isFloatName(name)) ? name : undefined;
};
// Adds the number types a tree names to found, a float type with the integer that holds its bits.
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- the walk fills the set
const namesIn = (node: unknown, found: Set<string>): void => {
  if (typeof node !== "object" || node === null) { return; }
  if (!Array.isArray(node)) {
    const own = ownName((key) => Reflect.get(node, key));
    if (own !== undefined) { found.add(own); }
    if (own !== undefined && isFloatName(own)) { found.add(bitsInteger(own)); }
  }
  for (const child of Object.values(node)) { namesIn(child, found); }
};

/**
 * The number types a tree names, sorted.
 * @param {unknown} node The tree.
 * @returns {readonly string[]} Their names, each once.
 */
export const numberNamesIn = (node: unknown): readonly string[] => {
  const found = new Set<string>();
  namesIn(node, found);
  return [...found].toSorted();
};

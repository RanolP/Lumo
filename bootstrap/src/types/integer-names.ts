import { isIntegerName } from "#src/types/integers.ts";

// The integer types a tree names: a Lumo module, an LMIR program or a LIPIR program, or any part of one. A type names
// One as a name, a literal as its suffix or its type, and a call such as `u3.parse(text)` as its head identifier.

const typeKinds: ReadonlySet<unknown> = new Set(["nameType", "int", "identifier"]);
// The integer type one object of the tree names, if it names one.
const ownName = (field: (key: string) => unknown): string | undefined => {
  const kind = field("kind");
  const typed = typeKinds.has(kind) || (kind === "name" && Array.isArray(field("args")));
  const name = typed ? field("name") ?? field("type") : field("suffix");
  return typeof name === "string" && isIntegerName(name) ? name : undefined;
};
const namesIn = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) { return node.flatMap((item: unknown) => namesIn(item)); }
  if (typeof node !== "object" || node === null) { return []; }
  const fields: ReadonlyMap<string, unknown> = new Map(Object.entries(node));
  const own = ownName((key) => fields.get(key));
  return [...own === undefined ? [] : [own], ...[...fields.values()].flatMap((child) => namesIn(child))];
};

/**
 * The integer types a tree names, sorted.
 * @param {unknown} node The tree.
 * @returns {readonly string[]} Their names, each once.
 */
export const integerNamesIn = (node: unknown): readonly string[] => [...new Set(namesIn(node))].toSorted();

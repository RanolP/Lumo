import type { Program } from "#src/lipir/syntax.ts";
import { integerNamesIn } from "#src/types/integer-names.ts";

// The integer types a LIPIR program names, in a type, a literal or a capability argument: the C runtime builds integer
// Capabilities for these alone, so a program that names i7 gets i7's and one that names only i32 gets none of u8's.

const cache = new WeakMap<Program, readonly string[]>();

/**
 * The integer types `lipir` names, sorted.
 * @param {Program} lipir The program.
 * @returns {readonly string[]} Their names.
 */
export const integersUsed = (lipir: Readonly<Program>): readonly string[] => {
  const known = cache.get(lipir);
  if (known !== undefined) { return known; }
  const names = integerNamesIn(lipir);
  cache.set(lipir, names);
  return names;
};

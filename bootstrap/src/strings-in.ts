// Every string in an LMIR value, as declarations name what they refer to: a name appears as a string somewhere in it.
// Values are not changed once made, so a value's strings are found once; only the value asked about keeps them, not each
// Object in it.
import { isMade } from "#src/syntax.ts";

const found = new WeakMap<object, ReadonlySet<string>>();

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- the walk fills the set
const walk = (item: unknown, strings: Set<string>): void => {
  if (typeof item === "string") { strings.add(item); } else if (typeof item === "object" && item !== null) {
    // A type is one object wherever it comes up, so its strings are found once.
    // eslint-disable-next-line no-use-before-define -- a value's strings are its parts'
    for (const child of isMade(item) ? stringsIn(item) : Object.values(item)) { walk(child, strings); }
  }
};

const stringsIn = (value: unknown): ReadonlySet<string> => {
  if (typeof value !== "object" || value === null) { return new Set(typeof value === "string" ? [value] : []); }
  const known = found.get(value);
  if (known !== undefined) { return known; }
  const strings = new Set<string>();
  for (const child of Object.values(value)) { walk(child, strings); }
  found.set(value, strings);
  return strings;
};

export { stringsIn };

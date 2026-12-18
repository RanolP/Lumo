// Every string in an LMIR value, as declarations name what they refer to: a name appears as a string somewhere in it.
// Values are not changed once made, so a value's strings are found once; only the value asked about keeps them, not each
// Object in it.
const found = new WeakMap<object, ReadonlySet<string>>();

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- the walk fills the set
const walk = (item: unknown, strings: Set<string>): void => {
  if (typeof item === "string") { strings.add(item); } else if (typeof item === "object" && item !== null) {
    for (const child of Object.values(item)) { walk(child, strings); }
  }
};

const stringsIn = (value: unknown): ReadonlySet<string> => {
  const known = typeof value === "object" && value !== null ? found.get(value) : undefined;
  if (known !== undefined) { return known; }
  const strings = new Set<string>();
  walk(value, strings);
  if (typeof value === "object" && value !== null) { found.set(value, strings); }
  return strings;
};

export { stringsIn };

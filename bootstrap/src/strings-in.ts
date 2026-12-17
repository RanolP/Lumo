// Every string in an LMIR value, as declarations name what they refer to: a name appears as a string somewhere in it.
const stringsIn = (value: unknown): ReadonlySet<string> => {
  const found = new Set<string>();
  const walk = (item: unknown): void => {
    if (typeof item === "string") { found.add(item); } else if (typeof item === "object" && item !== null) {
      for (const child of Object.values(item)) { walk(child); }
    }
  };
  walk(value);
  return found;
};

export { stringsIn };

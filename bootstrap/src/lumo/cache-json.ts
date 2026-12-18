// What the compiler keeps in its cache, as JSON that gives back an equal value: bigints and fields set to undefined, which
// JSON has no room for, are tagged on the way out and restored on the way in.
const bigintTag = "$bigint";
const undefinedTag = "$undefined";

const tagged = (_key: string, item: unknown): unknown => {
  if (typeof item === "bigint") { return { [bigintTag]: item.toString() }; }
  return item === undefined ? { [undefinedTag]: true } : item;
};

// Restores the tagged values of JSON. A reviver cannot give undefined, which would drop the field, so the holders of
// Tagged undefineds are noted and set once the whole value is read.
const restore = (text: string): unknown => {
  const holders: (readonly [object, string])[] = [];
  const value: unknown = JSON.parse(text, function revive(this: object, key: string, item: unknown): unknown {
    if (typeof item !== "object" || item === null) { return item; }
    if (bigintTag in item && typeof item[bigintTag] === "string") { return BigInt(item[bigintTag]); }
    if (undefinedTag in item) { holders.push([this, key]); }
    return item;
  });
  for (const [holder, key] of holders) { Reflect.set(holder, key, undefined); }
  return value;
};

/**
 * A value as JSON, bigints and undefined fields tagged.
 * @param {unknown} value - The value: plain objects, arrays, strings, numbers, booleans, bigints, null and undefined.
 * @returns {string} The JSON.
 */
const toJson = (value: unknown): string => JSON.stringify(value, tagged);

/**
 * A value as JSON as toJson writes it, without the fields of the given names wherever they are: a key that leaves out
 * what does not decide a value, as locs.
 * @param {unknown} value - The value.
 * @param {ReadonlySet<string>} left - The names of the fields to leave out.
 * @returns {string} The JSON.
 */
const toJsonWithout = (value: unknown, left: Readonly<ReadonlySet<string>>): string => JSON.stringify(value, (key, item: unknown) => (left.has(key) ? undefined : tagged(key, item)));

/**
 * The value toJson wrote. Most kept values have no tags, and read at the speed of plain JSON.
 * @param {string} text - The JSON.
 * @returns {unknown} The value.
 */
const fromJson = (text: string): unknown => (text.includes(bigintTag) || text.includes(undefinedTag) ? restore(text) : JSON.parse(text));

export { fromJson, toJson, toJsonWithout };

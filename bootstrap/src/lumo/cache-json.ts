// What the compiler keeps in its cache, as JSON that gives back an equal value: bigints and fields set to undefined, which
// JSON has no room for, are tagged on the way out and restored on the way in.
import type { Shape, Type } from "#src/syntax.ts";
import { isMade, made, shapeOf } from "#src/syntax.ts";
import { childTypes } from "#src/types/substitute.ts";

const bigintTag = "$bigint";
// A value that holds types is written as the types, each once and after those inside it, and then the value with each
// Type by its place among them; reading makes each again, so a type read is the one object of its spelling.
const typeTag = "$type";
const typesTag = "$types";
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

const isType = (item: unknown): item is Type => typeof item === "object" && item !== null && isMade(item);

// The JSON of a value whose types are written first, `tag` writing everything else.
const written = (value: unknown, tag: (key: string, item: unknown) => unknown): string => {
  const places = new Map<Type, number>();
  const texts: string[] = [];
  const place = (type: Type): { readonly [typeTag]: number } => {
    const known = places.get(type);
    if (known !== undefined) { return { [typeTag]: known }; }
    for (const child of childTypes(type)) { place(child); }
    const text = JSON.stringify(shapeOf(type), (key, item: unknown) => (isType(item) ? { [typeTag]: places.get(item) } : tag(key, item)));
    places.set(type, texts.length);
    texts.push(text);
    return { [typeTag]: texts.length - 1 };
  };
  const text = JSON.stringify(value, (key, item: unknown) => (isType(item) ? place(item) : tag(key, item)));
  return texts.length === 0 ? text : `{"${typesTag}":[${texts.join(",")}],"value":${text}}`;
};

// Puts the types in the places of a read value that name one.
const settle = (holder: object, types: readonly Type[]): void => {
  for (const [key, item] of Object.entries(holder) as (readonly [string, unknown])[]) {
    if (typeof item === "object" && item !== null) {
      if (typeTag in item && typeof item[typeTag] === "number") { Reflect.set(holder, key, types[item[typeTag]]); } else { settle(item, types); }
    }
  }
};

const settled = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null || !(typesTag in value) || !Array.isArray(value[typesTag]) || !("value" in value)) { return value; }
  const types: Type[] = [];
  for (const shape of value[typesTag] as readonly Shape[]) {
    settle(shape, types);
    types.push(made(shape));
  }
  settle(value, types);
  return value.value;
};

/**
 * A value as JSON, bigints and undefined fields tagged.
 * @param {unknown} value - The value: plain objects, arrays, strings, numbers, booleans, bigints, null and undefined.
 * @returns {string} The JSON.
 */
const toJson = (value: unknown): string => written(value, tagged);

/**
 * A value as JSON as toJson writes it, without the fields of the given names wherever they are: a key that leaves out
 * what does not decide a value, as locs.
 * @param {unknown} value - The value.
 * @param {ReadonlySet<string>} left - The names of the fields to leave out.
 * @returns {string} The JSON.
 */
const toJsonWithout = (value: unknown, left: Readonly<ReadonlySet<string>>): string => written(value, (key, item) => (left.has(key) ? undefined : tagged(key, item)));

/**
 * The value toJson wrote. Most kept values have no tags, and read at the speed of plain JSON.
 * @param {string} text - The JSON.
 * @returns {unknown} The value.
 */
const fromJson = (text: string): unknown => settled(text.includes(bigintTag) || text.includes(undefinedTag) ? restore(text) : JSON.parse(text));

export { fromJson, toJson, toJsonWithout };

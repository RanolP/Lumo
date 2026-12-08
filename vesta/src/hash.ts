import { createHash } from "node:crypto";

// Bump when the meaning of a key changes, so old cache entries are never read under the new meaning.
const keySchema = "vesta-key-v1";

type Canonical = string | number | boolean | null | readonly Canonical[] | { readonly [key: string]: Canonical };

// JSON with object keys sorted: the same value always gives the same bytes, whatever order it was built in.
const encode = (value: Canonical): string => {
  if (Array.isArray(value)) {return `[${value.map((item: Canonical) => encode(item)).join(",")}]`;}
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).toSorted(([left], [right]) => (left < right ? -1 : Number(left > right))).map(([key, item]) => `${JSON.stringify(key)}:${encode(item)}`).join(",")}}`;
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) {throw new Error(`cannot hash the number ${value}: keys hold integers only`);}
  return JSON.stringify(value);
};

const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

// A domain tag goes first so a blob and a key with the same bytes never share a hash.
const digest = (domain: string, value: Canonical): string => sha256(`${keySchema}\0${domain}\0${encode(value)}`);

export { type Canonical, digest, encode, keySchema, sha256 };

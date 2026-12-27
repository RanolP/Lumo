/* oxlint-disable eslint/no-magic-numbers, eslint/id-length, eslint/no-use-before-define, typescript/prefer-readonly-parameter-types -- the numbers are odds, the names are the variants of the generated enum, and a pattern holds patterns */
// Patterns over a type that bind exactly the names asked for, or-patterns among them.
import type { Parameter, Pattern, Random, Type } from "./language.ts";

const leaf = (random: Random, type: Type): Pattern => {
  if (type === "Bool" && random.chance(0.4)) { return { kind: "literal", value: random.chance(0.5) }; }
  if ((type === "i32" || type === "u8" || type === "i64") && random.chance(0.5)) { return { kind: "literal", value: BigInt(random.below(3)) }; }
  return { kind: "wildcard" };
};

const parts: Readonly<Record<"a" | "b" | "c" | "Pair" | "R", readonly Type[]>> = { a: ["i32"], b: ["Bool"], c: [], Pair: ["i32", "i32"], R: ["u8", "u8"] };
const tagsOf = (type: Type): readonly ("a" | "b" | "c" | "Pair" | "R")[] => {
  if (type === "E") { return ["a", "b", "c"]; }
  return type === "Pair" || type === "R" ? [type] : [];
};

interface Wanted { readonly type: Type; readonly names: readonly Parameter[]; readonly depth: number }

// Each name goes to a part that can bind it; undefined when some name has no part.
const made = (random: Random, tag: keyof typeof parts, { names, depth }: Wanted): Pattern | undefined => {
  const given: Parameter[][] = parts[tag].map(() => []);
  for (const name of names) {
    const open = parts[tag].flatMap((type, index) => type === name.type && given[index].length === 0 ? [index] : []);
    if (open.length === 0) { return undefined; }
    given[random.pick(open)].push(name);
  }
  const fields = parts[tag].map((type, index) => pattern(random, { type, names: given[index], depth: depth + 1 }));
  return fields.every((field) => field !== undefined) ? { kind: "made", tag, fields } : undefined;
};

const plain = (random: Random, wanted: Wanted): Pattern | undefined => {
  const { type, names, depth } = wanted;
  if (names.length === 1 && names[0].type === type && (tagsOf(type).length === 0 || depth > 1 || random.chance(0.4))) { return { kind: "bind", name: names[0].name }; }
  const tags = tagsOf(type);
  if (tags.length === 0 || depth > 2 || (names.length === 0 && random.chance(0.4))) { return names.length === 0 ? leaf(random, type) : undefined; }
  return made(random, random.pick(tags), wanted);
};

// One name at either place of a pair, with what the other place must be: the two alternatives may both match.
const crosswise = (random: Random, name: Parameter): Pattern => {
  const bound: Pattern = { kind: "bind", name: name.name };
  return { kind: "or", alternatives: [{ kind: "made", tag: "Pair", fields: [leaf(random, "i32"), bound] }, { kind: "made", tag: "Pair", fields: [bound, leaf(random, "i32")] }] };
};

const pattern = (random: Random, wanted: Wanted): Pattern | undefined => {
  if (wanted.type === "Pair" && wanted.names.length === 1 && wanted.names[0].type === "i32" && random.chance(0.35)) { return crosswise(random, wanted.names[0]); }
  if (wanted.depth > 2 || !random.chance(0.45)) { return plain(random, wanted); }
  const alternatives = [plain(random, wanted), plain(random, wanted)];
  return alternatives.every((each) => each !== undefined) ? { kind: "or", alternatives } : plain(random, wanted);
};

export { pattern, tagsOf };

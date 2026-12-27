/* oxlint-disable eslint/max-statements, eslint/no-magic-numbers, typescript/prefer-readonly-parameter-types -- the numbers are the inputs tried */
// The bodies and inputs of one program.
import type { Expression, Fn, Random, Type, Value } from "./language.ts";
import { parameters, places } from "./language.ts";
import { Generator } from "./generate.ts";
import type { Scope } from "./generate.ts";

const small = (random: Random): bigint => BigInt(random.pick([-1, 0, 1, 1, 2, 2, 3, 11]));

const value = (random: Random, type: Type): Value => {
  if (type === "i32" || type === "i64") { return small(random); }
  if (type === "u8") { return BigInt(random.below(4)); }
  if (type === "Bool") { return random.chance(0.5); }
  if (type === "Pair") { return { tag: "Pair", fields: [small(random), small(random)] }; }
  if (type === "R") {
    const from = BigInt(random.below(3));
    return { tag: "R", fields: [from, from + BigInt(random.below(3))] };
  }
  const tag = random.pick(["a", "b", "c"] as const);
  if (tag === "c") { return { tag, fields: [] }; }
  return { tag, fields: [tag === "a" ? small(random) : random.chance(0.5)] };
};

const inputs = (random: Random, mutating: boolean, count: number): readonly (readonly Value[])[] => Array.from({ length: count }, () => [...parameters, ...mutating ? places : []].map(({ type }) => value(random, type)));

// A body calls itself by a name of its own, which each copy of it replaces with the copy's.
const itself = (name: string): string => `${name}_self`;

const body = (random: Random, { name, result, mutating }: Pick<Fn, "name" | "result" | "mutating">, callees: Scope["callees"]): Expression => {
  const generator = new Generator(random);
  const scope: Scope = { names: [...parameters, ...mutating ? places : []], callees: [...callees, { name: itself(name), result, mutating, recursive: true }], mutating, depth: 0, performs: false, stops: undefined };
  const { statements, scope: after } = generator.statements(scope, random.below(mutating ? 6 : 3), result);
  const before = random.chance(0.2) ? generator.deferred(scope) : [];
  const given = random.chance(0.35) ? generator.matched(result, after) : generator.expression(result, after);
  return { kind: "block", statements: [...before, ...statements], result: given };
};

export { body, inputs, itself };

interface IntegerHandler {
  readonly trapping_add: (capabilities: () => { readonly Trap: TrapHandler }, left: string | number | bigint, right: string | number | bigint) => number | bigint;
}
interface TrapHandler { readonly trap: () => never }
interface CompareHandler { readonly compare: (capabilities: unknown, left: string | number | bigint, right: string | number | bigint) => string | undefined }
type Comparable = string | number | bigint;

export interface RuntimeIo {
  Console: {
    print: (capabilities: () => RuntimeIo, value: string) => [];
  };
  Loop: {
    next: (capabilities: () => RuntimeIo, value: string) => ["done"] | ["again", string];
  };
}

export const io = (): RuntimeIo => ({
  Console: {
    print: (_capabilities: () => RuntimeIo, value: string): [] => {
      process.stdout.write(`${value}\n`);
      return [];
    },
  },
  Loop: {
    next: (_capabilities: () => RuntimeIo, value: string): ["done"] | ["again", string] => {
      const next = Number(value) - 1;
      return next === 0 ? ["done"] : ["again", String(next)];
    },
  },
});

// This factory is embedded in emitted modules, so all of its runtime dependencies are arguments.
// Compare returns the tag of Ordering whose discriminant is the sign of left - right; tags lists them for -1, 0 and 1.
// Integers arrive as numbers or numeral strings and Strings as JavaScript strings; compared lists the keys of each kind.
export const integerRuntime = (instances: readonly (readonly [string, string, string])[], { compared, tags }: { readonly compared: readonly (readonly [string, "integer" | "string"])[]; readonly tags: readonly string[] }): Readonly<Record<string, IntegerHandler | TrapHandler | CompareHandler>> => {
  const maximumNumberInteger = 4_294_967_295n;
  const Trap = { trap: (): never => { throw new Error("lumo: integer overflow"); } };
  const additions = Object.fromEntries(instances.map(([key, minimum, maximum]) => [key, {
    trapping_add: (capabilities: () => { Trap: typeof Trap }, left: string | number | bigint, right: string | number | bigint): number | bigint => {
      const result = BigInt(left) + BigInt(right);
      if (result < BigInt(minimum) || result > BigInt(maximum)) { return capabilities().Trap.trap(); }
      return BigInt(maximum) <= maximumNumberInteger ? Number(result) : result;
    },
  }]));
  // JavaScript's < orders UTF-16 code units, which puts U+E000..U+FFFF after astral scalars; Lumo orders by scalar value.
  // Equal prefixes span the same code units, so one index walks both, and the longer String is the one with more code units.
  const comparisons = Object.fromEntries(compared.map(([key, kind]) => [key, {
    compare: (_capabilities: unknown, left: Comparable, right: Comparable): string | undefined => {
      if (kind === "integer") { return tags[Number(BigInt(left) > BigInt(right)) - Number(BigInt(left) < BigInt(right)) + 1]; }
      const [first, second] = [String(left), String(right)];
      for (let index = 0; index < first.length && index < second.length;) {
        const [one, other] = [first.codePointAt(index) ?? 0, second.codePointAt(index) ?? 0];
        if (one !== other) { return tags[Math.sign(one - other) + 1]; }
        index += String.fromCodePoint(one).length;
      }
      return tags[Math.sign(first.length - second.length) + 1];
    },
  }]));
  return { ...additions, ...comparisons, Trap };
};

interface IntegerHandler {
  readonly trapping_add: (capabilities: () => { readonly Trap: TrapHandler }, left: string | number | bigint, right: string | number | bigint) => number | bigint;
}
interface TrapHandler { readonly trap: () => never }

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
export const integerRuntime = (instances: readonly (readonly [string, string, string])[]): Readonly<Record<string, IntegerHandler | TrapHandler>> => {
  const maximumNumberInteger = 4_294_967_295n;
  const Trap = { trap: (): never => { throw new Error("lumo: integer overflow"); } };
  const additions = Object.fromEntries(instances.map(([key, minimum, maximum]) => [key, {
    trapping_add: (capabilities: () => { Trap: typeof Trap }, left: string | number | bigint, right: string | number | bigint): number | bigint => {
      const result = BigInt(left) + BigInt(right);
      if (result < BigInt(minimum) || result > BigInt(maximum)) { return capabilities().Trap.trap(); }
      return BigInt(maximum) <= maximumNumberInteger ? Number(result) : result;
    },
  }]));
  return { ...additions, Trap };
};

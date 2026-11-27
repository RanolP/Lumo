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

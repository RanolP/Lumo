export interface RuntimeIo {
  print: (capabilities: () => RuntimeIo, value: string) => [];
  next: (capabilities: () => RuntimeIo, value: string) => ["done"] | ["again", string];
}

export const io = (): RuntimeIo => ({
  print: (_capabilities: () => RuntimeIo, value: string): [] => {
    console.log(value);
    return [];
  },
  next: (_capabilities: () => RuntimeIo, value: string): ["done"] | ["again", string] => {
    const next = Number(value) - 1;
    return next === 0 ? ["done"] : ["again", String(next)];
  },
});

export interface RuntimeIo {
  print: (value: string) => [];
  next: (value: string) => ["done"] | ["again", string];
}

// STAND-IN: bundle type syntax not in spec.
export const io = (): RuntimeIo => ({
  print: (value: string): [] => {
    console.log(value);
    return [];
  },
  next: (value: string): ["done"] | ["again", string] => {
    const next = Number(value) - 1;
    return next === 0 ? ["done"] : ["again", String(next)];
  },
});

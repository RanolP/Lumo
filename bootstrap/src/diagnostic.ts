import type { Loc } from "#src/syntax.ts";

export class LtirTypeError extends Error {
  readonly loc: Loc;

  constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LtirTypeError";
    this.loc = loc;
  }
}

export const fail: (loc: Loc, message: string) => never = (loc: Loc, message: string): never => {
  throw new LtirTypeError(loc, message);
};

export const element = <T>(items: readonly T[], index: number, loc: Loc): T => {
  const item = items[index];
  if (item === undefined) {fail(loc, "internal error: missing checked list element");}
  return item;
};

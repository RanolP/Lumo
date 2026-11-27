import type { Loc } from "#src/syntax.ts";

export class LtirTypeError extends Error {
  public readonly loc: Loc;

  public constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LtirTypeError";
    this.loc = loc;
  }
}

export const fail: (loc: Loc, message: string) => never = (loc: Loc, message: string): never => {
  throw new LtirTypeError(loc, message);
};

export const element = <Item>(items: readonly Item[], index: number, loc: Loc): Item => {
  const item = items[index];
  if (item === undefined) {fail(loc, "internal error: missing checked list element");}
  return item;
};

// The default of a switch that names every kind; reaching it means a node outside the union got through.
export const unreachable = (node: never): never => {
  throw new Error(`internal error: unhandled node ${JSON.stringify(node)}`);
};

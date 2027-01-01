import { CompileError } from "#src/compile-error.ts";
import { InternalError } from "#src/internal-error.ts";
import type { Loc } from "#src/syntax.ts";

export class LtirTypeError extends CompileError {
  declare public readonly loc: Loc;

  public constructor(loc: Loc, said: string) {
    super(said, loc);
    this.name = "LtirTypeError";
  }

  public override at(loc: Loc): LtirTypeError { return new LtirTypeError(loc, this.said); }
}

// A mistake of the compiler's own, at a place in the program.
export const bug: (loc: Loc, what: string) => never = (loc: Loc, what: string): never => {
  throw new InternalError(loc, what);
};

export const fail: (loc: Loc, message: string) => never = (loc: Loc, message: string): never => {
  throw new LtirTypeError(loc, message);
};

// The place of what no program wrote.
export const nowhere: Loc = { line: 0, column: 0 };

export const element = <Item>(items: readonly Item[], index: number, loc: Loc = nowhere): Item => {
  const item = items[index];
  if (item === undefined) {bug(loc, "missing checked list element");}
  return item;
};

// The default of a switch that names every kind; reaching it means a node outside the union got through.
export const unreachable = (node: never): never => {
  throw new Error(`internal error: unhandled node ${JSON.stringify(node)}`);
};

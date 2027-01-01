import type { Loc } from "#src/syntax.ts";
import { PlacedError } from "#src/placed-error.ts";

// A mistake of the compiler's own, met at a place in a program that may have nothing wrong with it.
export class InternalError extends PlacedError {
  public constructor(loc: Loc, what: string) {
    super(`internal error: ${what}`, loc);
    this.name = "InternalError";
  }

  public at(loc: Loc): PlacedError { return new InternalError(loc, this.said.replace(/^internal error: /u, "")); }
}

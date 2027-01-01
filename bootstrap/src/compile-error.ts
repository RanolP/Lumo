import type { Loc } from "#src/syntax.ts";
import { PlacedError } from "#src/placed-error.ts";

// What is wrong with the program being compiled: changing its text can mend it. Whatever else the compiler throws is a
// Mistake in code, its own (internal-error.ts) or its caller's.
export class CompileError extends PlacedError {
  public constructor(said: string, loc?: Loc) {
    super(said, loc);
    this.name = "CompileError";
  }

  public at(loc: Loc): PlacedError { return new CompileError(this.said, loc); }
}

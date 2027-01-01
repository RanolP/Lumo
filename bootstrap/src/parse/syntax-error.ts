import { CompileError } from "#src/compile-error.ts";
import type { Loc } from "#src/syntax.ts";

export class LtirSyntaxError extends CompileError {
  declare public readonly loc: Loc;

  public constructor(loc: Loc, said: string) {
    super(said, loc);
    this.name = "LtirSyntaxError";
  }

  public override at(loc: Loc): LtirSyntaxError { return new LtirSyntaxError(loc, this.said); }
}

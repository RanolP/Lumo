import { CompileError } from "#src/compile-error.ts";

// A place in Lumo source; with an anchor, its line counts from the first line of that top-level declaration (syntax.ts).
export interface Loc {
  readonly line: number;
  readonly column: number;
  readonly anchor?: string;
}

export class LumoSyntaxError extends CompileError {
  declare public readonly loc: Loc;

  public constructor(loc: Loc, said: string) {
    super(said, loc);
    this.name = "LumoSyntaxError";
  }

  public override at(loc: Loc): LumoSyntaxError { return new LumoSyntaxError(loc, this.said); }
}

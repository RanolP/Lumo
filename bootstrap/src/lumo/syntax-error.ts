import { CompileError } from "#src/compile-error.ts";

// A place in Lumo source; with an anchor, its line counts from the first line of that top-level declaration (syntax.ts).
export interface Loc {
  readonly line: number;
  readonly column: number;
  readonly anchor?: string;
}

export class LumoSyntaxError extends CompileError {
  declare public readonly loc: Loc;
  // Where the name the error is about is declared, when that is where to mend it.
  public readonly declared: Loc | undefined;

  public constructor(loc: Loc, said: string, declared?: Loc) {
    super(said, loc);
    this.name = "LumoSyntaxError";
    this.declared = declared;
  }

  public override at(loc: Loc): LumoSyntaxError { return new LumoSyntaxError(loc, this.said, this.declared); }
}

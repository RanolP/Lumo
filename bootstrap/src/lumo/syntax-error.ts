// A place in Lumo source; with an anchor, its line counts from the first line of that top-level declaration (syntax.ts).
export interface Loc {
  readonly line: number;
  readonly column: number;
  readonly anchor?: string;
}

export const LumoSyntaxError = class extends Error {
  public readonly loc: Loc;

  public constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LumoSyntaxError";
    this.loc = loc;
  }
};

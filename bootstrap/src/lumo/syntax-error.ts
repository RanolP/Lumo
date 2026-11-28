export interface Loc {
  readonly line: number;
  readonly column: number;
}

export const LumoSyntaxError = class extends Error {
  public readonly loc: Loc;

  public constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LumoSyntaxError";
    this.loc = loc;
  }
};

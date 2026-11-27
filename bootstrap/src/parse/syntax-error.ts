import type { Loc } from "#src/syntax.ts";

export class LtirSyntaxError extends Error {
  public readonly loc: Loc;

  public constructor(loc: Loc, message: string) {
    super(`${loc.line}:${loc.column}: ${message}`);
    this.name = "LtirSyntaxError";
    this.loc = loc;
  }
}

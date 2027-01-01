import type { Loc } from "#src/syntax.ts";

// An error that may know where in the program it was met. Its message starts with the line and column; said is without them.
export abstract class PlacedError extends Error {
  public readonly loc: Loc | undefined;
  public readonly said: string;

  public constructor(said: string, loc?: Loc) {
    super(loc === undefined ? said : `${loc.line}:${loc.column}: ${said}`);
    this.name = "PlacedError";
    this.said = said;
    this.loc = loc;
  }

  // The same error at another place.
  public abstract at(loc: Loc): PlacedError;
}

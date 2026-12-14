// A token of a stage0 tree. A tree is as large as its input many times over, so its tokens keep a byte offset and find
// Their line and column only when asked.
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Positions } from "#src/stage0/positions.ts";
import type { TreeToken } from "#src/stage0/tree.ts";

export class Token implements TreeToken {
  public readonly type = "token";
  public readonly kind: string;
  public readonly text: string;
  public readonly at: number;
  public readonly missing: boolean;
  public readonly field: string | undefined;
  readonly #positions: Readonly<Positions>;

  public constructor(positions: Readonly<Positions>, written: Omit<TreeToken, "loc" | "type">) {
    this.#positions = positions;
    ({ kind: this.kind, text: this.text, at: this.at, missing: this.missing, field: this.field } = written);
  }

  public get loc(): Loc { return this.#positions.loc(this.at); }
}

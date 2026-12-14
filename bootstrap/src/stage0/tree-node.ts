// A node of a stage0 tree, which keeps the byte offset of its first token and finds its line and column only when asked.
import type { TreeChild, TreeNode } from "#src/stage0/tree.ts";
import type { Loc } from "#src/lumo/syntax-error.ts";
import type { Positions } from "#src/stage0/positions.ts";

export class Node implements TreeNode {
  public readonly type = "node";
  public readonly kind: string;
  public readonly children: readonly TreeChild[];
  public readonly field: string | undefined;
  readonly #at: number;
  readonly #positions: Readonly<Positions>;

  public constructor(positions: Readonly<Positions>, written: Omit<TreeNode, "loc" | "type">, at: number) {
    this.#positions = positions;
    this.#at = at;
    ({ kind: this.kind, children: this.children, field: this.field } = written);
  }

  public get loc(): Loc { return this.#positions.loc(this.#at); }
}

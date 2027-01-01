// The lossless tree of a Lumo file, its comments and blanks among its tokens, for tools that read or rewrite text: it comes
// Back for a file with syntax errors too, with all of them. Its shape follows the grammar and changes with it.
// eslint-disable-next-line import/no-namespace -- a parser is its module, which tree.ts takes whole.
import * as parser from "#src/stage0/lumo.js";
import { errorMessage, parseWith } from "#src/stage0/tree.ts";
import { Positions } from "#src/stage0/positions.ts";
import type { TreeNode } from "#src/stage0/tree.ts";

// Offsets are UTF-16 indices into the text; offsetOf gives that of a token's place in the tree.
interface Tree { readonly root: TreeNode; readonly errors: readonly { readonly start: number; readonly message: string }[]; readonly offsetOf: (at: number) => number }

/**
 * A Lumo file's tree.
 * @param {string} text - The file's text.
 * @returns {Tree} The tree and the syntax errors.
 */
const treeOf = (text: string): Tree => {
  const positions = new Positions(text);
  const { root, errors } = parseWith(parser, positions);
  const offsetOf = (at: number): number => positions.index(at);
  return { root, errors: errors.map((error) => ({ start: offsetOf(error.at), message: errorMessage(error) })), offsetOf };
};

export { treeOf };
export { LineIndex } from "#src/liblumoc/line-index.ts";
export type { Position, Range } from "#src/liblumoc/line-index.ts";
export type { Tree };
export type { TreeChild, TreeError, TreeNode, TreeToken } from "#src/stage0/tree.ts";

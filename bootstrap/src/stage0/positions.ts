// Where each UTF-8 byte offset of a stage0 parser's tokens falls in the JavaScript string: its UTF-16 index, and its line
// And column counted as the old lexer counted them, one column per UTF-16 unit. A byte inside a character falls where
// The character starts, and an offset past the end falls just past the last character.
import type { Loc } from "#src/lumo/syntax-error.ts";

const encoder = new TextEncoder();
const halves = 2;
// The most bytes UTF-8 takes for one character.
const widest = 4;

// The first offset in starts above at, minus one: the entry at or below it. starts ascends and starts[0] is 0.
const floor = (starts: Readonly<ArrayLike<number>>, at: number): number => {
  let [low, high] = [0, starts.length];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / halves);
    if (starts[middle] <= at) { low = middle; } else { high = middle; }
  }
  return low;
};

export class Positions {
  // The UTF-16 index of each byte, or undefined when every character is one byte and one unit, as in ASCII text.
  private readonly indices: Int32Array | undefined;
  // The UTF-16 index each line starts at.
  private readonly lines: number[] = [0];
  private readonly length: number;
  private readonly anchor: string | undefined;
  public readonly source: string;

  // With an anchor, the source is one top-level declaration, and each loc is anchored to it.
  public constructor(source: string, anchor?: string) {
    this.source = source;
    this.length = source.length;
    this.anchor = anchor;
    for (let index = source.indexOf("\n"); index !== -1; index = source.indexOf("\n", index + 1)) { this.lines.push(index + 1); }
    const bytes = encoder.encode(source);
    this.indices = bytes.length === source.length ? undefined : Positions.unitIndices(source, bytes.length);
  }

  private static unitIndices(source: string, byteLength: number): Int32Array {
    const indices = new Int32Array(byteLength);
    const scratch = new Uint8Array(widest);
    let [byte, index] = [0, 0];
    for (const character of source) {
      const { written } = encoder.encodeInto(character, scratch);
      indices.fill(index, byte, byte + written);
      byte += written;
      index += character.length;
    }
    return indices;
  }

  public index(at: number): number {
    if (this.indices === undefined) { return Math.min(at, this.length); }
    return at < this.indices.length ? this.indices[at] : this.length;
  }

  public loc(at: number): Loc {
    const index = this.index(at);
    const line = floor(this.lines, index);
    // An offset past the end stands past the last character, which a final line feed puts on a line of its own.
    const loc = { line: line + 1, column: index - this.lines[line] + 1 };
    return this.anchor === undefined ? loc : { ...loc, anchor: this.anchor };
  }
}

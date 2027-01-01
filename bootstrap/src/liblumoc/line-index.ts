// Positions in a text as the editor tools use them: offsets are UTF-16 indices into the JavaScript string, and LSP
// Positions are zero-based lines and UTF-16 characters (tooling.typ, 기반).

interface Position { readonly line: number; readonly character: number }
interface Range { readonly start: number; readonly end: number }

const halves = 2;
// A line break written as `\r\n` takes two units before the next line.
const crlf = 2;

// The offset of each line's start.
const lineStarts = (text: string): readonly number[] => {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) { starts.push(index + 1); }
  return starts;
};

// The first entry of starts above at, minus one: the line at holds. starts ascends and starts[0] is 0.
const lineOf = (starts: readonly number[], at: number): number => {
  let [low, high] = [0, starts.length];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / halves);
    if ((starts[middle] ?? 0) <= at) { low = middle; } else { high = middle; }
  }
  return low;
};

class LineIndex {
  public readonly text: string;
  private readonly starts: readonly number[];

  public constructor(text: string) {
    this.text = text;
    this.starts = lineStarts(text);
  }

  public get lineCount(): number { return this.starts.length; }

  public position(offset: number): Position {
    const clamped = Math.max(0, Math.min(offset, this.text.length));
    const line = lineOf(this.starts, clamped);
    return { line, character: clamped - (this.starts[line] ?? 0) };
  }

  // The offset of an LSP position; a character past its line's end stands at the end of the line.
  public offset(position: Readonly<Position>): number {
    if (position.line >= this.starts.length) { return this.text.length; }
    const start = this.starts[position.line] ?? 0;
    return Math.min(start + position.character, this.lineEnd(position.line));
  }

  // The offset of a compiler Loc: one-based line and column, the column counted in UTF-16 units.
  public locOffset(line: number, column: number): number {
    return this.offset({ line: line - 1, character: column - 1 });
  }

  // The offset just before line's line break, or the end of the text on the last line.
  public lineEnd(line: number): number {
    const next = this.starts.at(line + 1);
    if (next === undefined) { return this.text.length; }
    return this.text.slice(next - crlf, next) === "\r\n" ? next - crlf : next - 1;
  }
}

export { LineIndex };
export type { Position, Range };

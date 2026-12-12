// Where each UTF-8 byte offset of a stage0 parser's tokens falls in the JavaScript string: its UTF-16 index, and its line
// And column counted as the old lexer counted them, one column per UTF-16 unit.
import type { Loc } from "#src/lumo/syntax-error.ts";

const encoder = new TextEncoder();

export class Positions {
  private readonly indices: number[] = [];
  private readonly locs: Loc[] = [];
  private next: Loc = { line: 1, column: 1 };
  private end = 0;

  public constructor(source: string) {
    for (const character of source) { this.add(character); }
  }

  public index(at: number): number { return this.indices[at] ?? this.end; }
  public loc(at: number): Loc { return this.locs[at] ?? this.next; }

  private add(character: string): void {
    for (let byte = encoder.encode(character).length; byte > 0; byte -= 1) {
      this.indices.push(this.end);
      this.locs.push(this.next);
    }
    this.next = character === "\n" ? { line: this.next.line + 1, column: 1 } : { line: this.next.line, column: this.next.column + character.length };
    this.end += character.length;
  }
}

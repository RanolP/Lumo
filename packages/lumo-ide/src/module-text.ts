// A module's text: its files joined in path order, each ending in a line break, as vesta joins them (lumo.typ, 모듈), and
// The way back from a line of the joined text to the file and line it came from.
import { LineIndex } from "#ide/text.ts";
import type { Loc } from "lumo-bootstrap/src/syntax.ts";
import type { Range } from "#ide/text.ts";
import { absolute } from "lumo-bootstrap/src/lumo/anchors.ts";

interface SourceFile { readonly path: string; readonly text: string }
interface FilePart { readonly path: string; readonly text: string; readonly firstLine: number; readonly lines: Readonly<LineIndex> }
// A place in one file: its path and a range of UTF-16 offsets into its text.
interface Place { readonly path: string; readonly range: Range }

// The end of an identifier or a number from offset, or the one character there, so that a compiler error at a loc marks
// The token it starts.
const tokenEnd = (text: string, offset: number): number => {
  const word = /^[\p{XID_Continue}$]+/u.exec(text.slice(offset))?.[0];
  if (word !== undefined) { return offset + word.length; }
  return Math.min(text.length, offset + 1);
};

class ModuleText {
  public readonly name: string;
  public readonly text: string;
  public readonly parts: readonly FilePart[];

  public constructor(name: string, files: readonly SourceFile[]) {
    this.name = name;
    let line = 1;
    this.parts = files.map((file) => {
      const text = file.text.endsWith("\n") ? file.text : `${file.text}\n`;
      const part = { path: file.path, text, firstLine: line, lines: new LineIndex(text) };
      line += part.lines.lineCount - 1;
      return part;
    });
    this.text = this.parts.map((part) => part.text).join("");
  }

  // The file a line of the joined text is in, or the first file when there is none.
  public partAt(line: number): FilePart | undefined {
    return this.parts.findLast((part) => part.firstLine <= line) ?? this.parts[0];
  }

  // The file and range a compiler loc of the joined text points into, anchored to a declaration or not: the token that
  // Starts there.
  public place(anchored: Readonly<Loc>): Place | undefined {
    const loc = absolute(anchored, this.text);
    const part = this.partAt(loc.line);
    if (part === undefined) { return undefined; }
    const start = part.lines.locOffset(loc.line - part.firstLine + 1, loc.column);
    return { path: part.path, range: { start, end: tokenEnd(part.text, start) } };
  }
}

export { ModuleText, tokenEnd };
export type { FilePart, Place, SourceFile };

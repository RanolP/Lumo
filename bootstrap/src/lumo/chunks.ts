// A module's text split at its top-level declarations (tooling.typ, 질의 목록): each piece is parsed on its own, keyed by
// Its text, with its locs anchored to it (tooling.typ, 위치), so an edit elsewhere in the module leaves it, and everything
// Computed from it, as it was. A declaration starts on a line that begins with one of the words that start a declaration,
// Or with an attribute, which takes the declaration after it along. Comment lines go with the piece above them, as the
// Blank lines do, so an edit to the comment above a declaration leaves the declaration's locs as they were. The split
// Reads no tokens: a line that only looks like a start, inside a comment or a string, splits a declaration in two, and
// Then a piece does not parse, and the module is parsed whole.
import { textHash } from "#src/text-hash.ts";

interface Chunk {
  // Names the declaration: the hash of its first line that is not an attribute, numbered when two are the same.
  readonly anchor: string;
  // The line of the module the piece starts on, from 1.
  readonly line: number;
  readonly text: string;
}

const start = /^(?:(?:fn|enum|struct|cap|impl|ext|type|import)\b|#\[)/u;
const attributeLine = /^#\[[^\]]*\]\s*$/u;
const commentLine = /^\s*\/\//u;
const anchorWidth = 16;

// Whether a line says nothing to the split: blank, or a comment.
const silent = (line: string): boolean => line.trim() === "" || commentLine.test(line);

// The lines a piece starts on, from 0: the first line, and each start not attributed by the line before it.
const heads = (lines: readonly string[]): readonly number[] => {
  const found = [0];
  let attributed = false;
  for (const [index, line] of lines.entries()) {
    if (start.test(line) && !attributed && index > 0) { found.push(index); }
    if (!silent(line)) { attributed = attributeLine.test(line); }
  }
  return found;
};

// The anchor of a piece, before numbering: the hash of the line that names it, its first that is not an attribute, a
// Comment or blank, so the declarations under one attribute, as tests are, are told apart by their own lines.
const named = (lines: readonly string[]): string => textHash(lines.find((line) => !silent(line) && !attributeLine.test(line)) ?? "").slice(0, anchorWidth);

/**
 * A module's text as its top-level declarations, in order; joined, their texts are the module's.
 * @param {string} source - The module's text.
 * @returns {readonly Chunk[]} The pieces.
 */
const chunksOf = (source: string): readonly Chunk[] => {
  const lines = source.split("\n");
  const found = heads(lines);
  const seen = new Map<string, number>();
  return found.map((head, index) => {
    const end = found[index + 1] ?? lines.length;
    const own = lines.slice(head, end);
    const base = named(own);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { anchor: count === 1 ? base : `${base}~${count}`, line: head + 1, text: `${own.join("\n")}${end < lines.length ? "\n" : ""}` };
  });
};

// The anchors of the text asked for last, by the text: the locs of one module are placed in a run, each asking again.
const last = new Map<string, ReadonlyMap<string, number>>();

/**
 * The line each anchor of a module's text starts on, from 1.
 * @param {string} source - The module's text.
 * @returns {ReadonlyMap<string, number>} The lines, by anchor.
 */
const anchorsOf = (source: string): ReadonlyMap<string, number> => {
  const known = last.get(source);
  if (known !== undefined) { return known; }
  const anchors = new Map(chunksOf(source).map((chunk) => [chunk.anchor, chunk.line]));
  last.clear();
  last.set(source, anchors);
  return anchors;
};

export { anchorsOf, chunksOf };
export type { Chunk };

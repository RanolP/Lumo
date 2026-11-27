import type { Cursor } from "#src/parse/cursor.ts";
import type { Pattern } from "#src/syntax.ts";

const parsePattern = (cursor: Cursor): Pattern => {
  const token = cursor.current();
  if (token.kind === "tag") {
    cursor.take();
    return { kind: "tagPattern", value: token.text, loc: token.loc };
  }
  if (cursor.at("(")) {return { kind: "tuplePattern", items: cursor.delimited("(", ")", () => parsePattern(cursor)), loc: token.loc };}
  const name = cursor.valueIdentifier();
  return { kind: "capturePattern", name: name.text, loc: name.loc };
};

export { parsePattern };

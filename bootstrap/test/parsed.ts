// A Lumo module parsed by its declarations, as the compiler parses it, with its lines counted from its first line, as
// The parser read whole would count them.
import type { Module } from "#src/lumo/syntax.ts";
import { absoluteLocs } from "#src/lumo/anchors.ts";
import { parse as parseChunks } from "#src/lumo/parse.ts";
import { queries } from "./linking.ts";

export const parse = (source: string): Module => absoluteLocs(parseChunks(source, queries), source);

import type { Module } from "#src/lumo/syntax.ts";
import { readLumo } from "#src/stage0/lumo-ast.ts";

// Each source read once per process: every link reads the same core modules again, and the AST is never changed.
const read = new Map<string, Module>();

export const parse = (source: string): Module => {
  const known = read.get(source);
  if (known !== undefined) { return known; }
  const module = readLumo(source);
  read.set(source, module);
  return module;
};

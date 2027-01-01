import { arraySource, byteSource, textSource } from "#runtime/arrays.ts";
import { readFile, writeFile } from "node:fs/promises";
import { arithmeticSource } from "#runtime/arithmetic.ts";
import assert from "node:assert/strict";
import { conversionRuntime } from "#runtime/convert.ts";
import { floatSource } from "#runtime/float.ts";
import { integerRuntime } from "#runtime/io.ts";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

const destination = new URL("../src/target/javascript-runtime-annotations.ts", import.meta.url);
const runtime = (name: string): URL => new URL(`../runtime/${name}.ts`, import.meta.url);

const between = (source: string, first: string, last: string): string => {
  const start = source.indexOf(first);
  const end = source.indexOf(last, start);
  assert.ok(start !== -1 && end > start, `runtime source between ${first} and ${last}`);
  return source.slice(start, end);
};

const factory = (source: string, name: string, end = "\n};"): string => {
  const prefix = `const ${name} = `;
  return `${between(source, prefix, end).slice(prefix.length)}${end.slice(0, -1)}`;
};

const typesOnly = (source: string): string => source.replaceAll(/^\s*\/\/[^\n]*\n/gmu, "");

// What stands between two places of a file whose functions a factory embeds: their code and types, without comments.
const embedded = (source: string, first: string, last: string): string => typesOnly(between(source, first, last));

const arrays = (source: string): Readonly<{ readonly array: string; readonly bytes: string; readonly text: string }> => {
  const [shared, changed] = [embedded(source, "type Size", "// An array a write"), embedded(source, "type Open", "// Core's Array[T]")];
  const [views, viewing, handler] = [embedded(source, "type View", "// How many bytes after"), embedded(source, "const roomAfter", "interface ByteHandler"), embedded(source, "interface ByteHandler", "// Core's ByteArray")];
  const textTypes = embedded(source, "interface TextHandler", "// The Text of String");
  return {
    array: `((wide: boolean, dup?: (value: unknown) => unknown, drop?: (value: unknown) => unknown) => { ${shared} ${changed} return (${factory(source, "arrayRuntime")})(wide, dup, drop); })`,
    bytes: `((wide: boolean) => { ${shared} ${views} ${viewing} ${handler} return (${factory(source, "byteRuntime")})(wide); })`,
    text: `(() => { ${views} ${textTypes} return (${factory(source, "textRuntime")})(); })`,
  };
};

const arithmetics = (source: string): string => `((instances: Instances): Readonly<Record<string, unknown>> => { ${embedded(source, "type Trapping", "// The functions above")}return arithmeticRuntime(instances); })`;

// The float factory embeds every function of its file, so all that stands between them is comments and types.
const floats = (source: string): string => {
  const functions = between(source, "interface Format", "// The functions above").replaceAll(/^\/\/[^\n]*\n/gmu, "");
  return `((instances: readonly Instance[], values: Values): Readonly<Record<string, unknown>> => { ${functions}return floatRuntime(instances, values); })`;
};

const gap = (typed: string, stripped: string): readonly (readonly [number, string])[] => {
  let start = 0;
  const patches: (readonly [number, string])[] = [];
  for (const [position, match] of [...stripped.matchAll(/\S/gu)].entries()) {
    const annotation = typed.slice(start, match.index);
    if (annotation.trim() !== "") { patches.push([position, annotation]); }
    start = match.index + match[0].length;
  }
  assert.equal(typed.slice(start).trim(), "", "runtime annotation after the final token");
  return patches;
};

const overlay = (name: string, typed: string, javascript: string): string => {
  const stripped = stripTypeScriptTypes(`(${typed})`).slice(1, -1);
  assert.equal(stripped.replaceAll(/\s/gu, ""), javascript.replaceAll(/\s/gu, ""), `executable source for ${name}`);
  return `  ${name}: {\n${gap(typed, stripped).map(([index, type]) => `    ${index}: ${JSON.stringify(type)},\n`).join("")}  },\n`;
};

const generated = async (): Promise<string> => {
  const [io, convert, arrayFile, float, arithmetic] = await Promise.all((["io", "convert", "arrays", "float", "arithmetic"] as const).map(async (name) => { const source = await readFile(runtime(name), "utf8"); return source; }));
  const declarations = typesOnly(`${between(io, "interface TrapHandler", "// One file table")}${between(convert, "type Integer", "// This factory")}${between(arithmetic, "type Operator", "type Trapping")}`);
  const { array, bytes, text } = arrays(arrayFile);
  const factories = [overlay("arithmetic", arithmetics(arithmetic), arithmeticSource), overlay("integer", factory(io, "integerRuntime"), integerRuntime.toString()), overlay("conversion", factory(convert, "conversionRuntime"), conversionRuntime.toString()), overlay("array", array, arraySource), overlay("bytes", bytes, byteSource), overlay("text", text, textSource), overlay("float", floats(float), floatSource)];
  return `/* oxlint-disable eslint/max-lines -- generated */\n// Generated by bootstrap/test/javascript-runtime-annotations.test.ts.\n\nconst runtimeTypeDeclarations = ${JSON.stringify(declarations)};\n\nconst runtimeOverlays = {\n${factories.join("")}} as const;\n\nexport { runtimeOverlays, runtimeTypeDeclarations };\n`;
};

await test("generated runtime annotations follow the same executable factory source", async () => {
  const expected = await generated();
  if (process.argv.includes("--write")) { await writeFile(destination, expected); }
  assert.equal(await readFile(destination, "utf8"), expected, "refresh with node bootstrap/test/javascript-runtime-annotations.test.ts --write");
});

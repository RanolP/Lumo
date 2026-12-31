import assert from "node:assert/strict";
import { chunksOf } from "#src/lumo/chunks.ts";
import { counted } from "./counted-queries.ts";
import { linkLumo } from "#src/link.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";

// What a link parses (tooling.typ, 질의 목록).

// The texts parsed to compile a program of one module, and those of each module of the library.
interface Parsed { readonly parsed: readonly string[]; readonly library: readonly (readonly [string, readonly string[]])[] }
const parsedBy = async (source: string): Promise<Parsed> => {
  const { queries, ran } = counted();
  const modules = await readCoreModules();
  linkLumo([{ name: "a", source, package: "a" }, ...modules], "a", { queries });
  return { parsed: ran("lumo.parse").map((key) => key.slice(key.indexOf("\n") + 1)), library: modules.map((module) => [module.name, chunksOf(module.source).map(({ text }) => text)] as const) };
};

await test("a program parses the modules of the packages it reaches and no others", async () => {
  const [without, reaching] = await Promise.all(["fn main(): i32 = 0\n", "import std.io\nfn main(): i32 = 0\n"].map(async (source) => {
    const { parsed, library } = await parsedBy(source);
    return library.flatMap(([name, declarations]) => declarations.every((text) => parsed.includes(text)) ? [name] : []);
  }));
  assert.deepEqual(without.filter((name) => name.startsWith("std")), []);
  assert.ok(without.includes("core"));
  assert.ok(["std.cli", "std.fs", "std.io", "std.os", "std.test"].every((name) => reaching.includes(name)));
});

await test("the impls of the integer types are parsed once however many types a program names", async () => {
  const written = "impl Target: TryFrom[Source]";
  const [few, many] = await Promise.all(["fn main(): i32 = 0\n", "fn f(a: u3, b: u5, c: u7, d: i9): i32 = 0\nfn main(): i32 = 0\n"].map(async (source) => {
    const { parsed, library } = await parsedBy(source);
    const own = new Set(library.flatMap(([, declarations]) => declarations));
    return parsed.filter((text) => text.startsWith("impl ") && !own.has(text));
  }));
  assert.equal(few.filter((text) => text.startsWith(written)).length, 1);
  assert.deepEqual(many, few);
});

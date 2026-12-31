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

await test("an impl of a library gives a program no number type that the program names nowhere", async () => {
  const modules = await readCoreModules();
  // A fn type performs the implicit caps at every number type of the program (lumo.typ, RuntimeCapabilities).
  const linked = (source: string): string => JSON.stringify(linkLumo([{ name: "a", source: `import std.io\nfn apply(f: fn(i32) -> i32): i32 = f(1)\n${source}`, package: "a" }, ...modules], "a").declarations);
  // Std.test, which std.io's package holds, implements Shown for f32, f64 and i16.
  const none = linked("fn main(): i32 = 0\n");
  assert.ok(!none.includes("FloatAdd") && !none.includes('"i16"'));
  assert.ok(linked("fn main(): i32 = { let x = 0.5; 0 }\n").includes("FloatAdd"));
  assert.ok(linked("fn main(x: i16): i32 = 0\n").includes('"i16"'));
  // The program's own are checked all the same.
  assert.throws(() => linked("cap Shape { fn area(self: Self): i32; }\nimpl i16: Shape { fn area(self: i16): i32 = self; }\nfn main(): i32 = 0\n"), /expected i32, got i16/u);
});

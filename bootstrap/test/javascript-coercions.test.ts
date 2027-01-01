import assert from "node:assert/strict";
import { emitArtifacts } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { readFile } from "node:fs/promises";
import { run } from "./program.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const fixtures = new URL("fixtures/", import.meta.url);
const rejected = ["union-exit", "width-order", "generic-observer", "rolled-tag", "conditional-conversions", "numeral-spellings", "canonical-width"];
const modes = ["js", "ts", "js:dts"] as const;

const rejectOnBothTargets = (source: string): void => {
  const program = toLtir(source, "ltir");
  for (const mode of modes) {
    assert.throws(() => emitArtifacts(program, { mode }), /^CompileError: JS representation of .* is undecided$/u);
  }
  assert.throws(() => emitC(program), /^CompileError: C representation of .* is undecided$/u);
};

await test("JS and C reject the same sums without a supported representation", async () => {
  await Promise.all(rejected.map(async (fixture) => {
    const source = await readFile(new URL(`${fixture}.ltir`, fixtures), "utf8");
    rejectOnBothTargets(source);
  }));
});

await test("a shared first tag cannot discriminate two record alternatives", () => {
  rejectOnBothTargets("type WithInteger = mu X. `number` | (`link`, X)\ntype WithTag = mu X. `text` | (`link`, X)\nfn main(value: (`pair`, `5`, WithInteger) | (`pair`, `5`, WithTag)): return () := let _ = drop value in return ()");
});

await test("an all-tag sum and discriminated records widen only their integer fields", async () => {
  const source = "type Digits = `0` | `1`\ntype Before = (`a`, `5`) | (`b`, i32)\ntype After = (`a`, i64) | (`b`, i32)\nfn digit(value: Digits): return i64 := return value\nfn record(value: Before): return After := return value\nfn main(): return (i64, After, After) := let zero = digit(`0`) in let first = record((`a`, `5`)) in let second = record((`b`, `7`)) in return (zero, first, second)";
  const zero = 0n;
  const five = 5n;
  const seven = 7;
  assert.deepEqual(await run(source), [zero, ["a", five], ["b", seven]]);
});

await test("a list widens a tag sum in each element without converting its discriminants", async () => {
  const source = "type Digits = `0` | `1`\ntype TagTail = `nil` | (`cons`, Digits, `nil`)\ntype IntTail = `nil` | (`cons`, i32, `nil`)\ntype Before = `nil` | (`cons`, Digits, TagTail)\ntype After = `nil` | (`cons`, i32, IntTail)\nfn list(value: Before): return After := return value\nfn main(): return After := list((`cons`, `0`, (`cons`, `1`, `nil`)))";
  assert.deepEqual(await run(source), ["cons", 0, ["cons", 1, "nil"]]);
});

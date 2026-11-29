import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

await test("usize is equivalent to u64 while C preserves its native size_t representation", () => {
  const program = toLtir("fn widen(x: usize): return u64 := return x\nfn narrow(x: u64): return usize := return x\nfn main(): return () := return ()", "ltir");
  const source = emitC(program);
  assert.match(source, /size_t arg_0/u);
  assert.match(source, /_Static_assert\(SIZE_MAX == UINT64_MAX/u);
});

await test("C rejects mixed sums with an undecided representation while the checker accepts them", () => {
  const program = toLtir("fn discard(x: String | i64): return () := let _ = drop x in return ()\nfn main(): return () := let _ = discard({ `hello` : String }) in discard({ `7` : i64 })", "ltir");
  assert.throws(() => emitC(program), /C representation of String \| i64 is undecided/u);
});

await test("compatible native tail calls retain the musttail annotation", () => {
  const program = toLtir("fn second(x: String): return String := return x\nfn first(x: String): return String := second(x)\nfn main(): return () := return ()", "ltir");
  assert.match(emitC(program), /LUMO_MUSTTAIL return/u);
});

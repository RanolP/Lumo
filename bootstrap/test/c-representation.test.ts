import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

await test("C emits usize as size_t and asserts the width of the target it emits for", () => {
  const program = toLtir("fn id(x: usize): return usize := return x\nfn main(): return () := return ()", "ltir");
  assert.match(emitC(program), /size_t arg_0/u);
  assert.match(emitC(program), /_Static_assert\(SIZE_MAX == UINT64_MAX/u);
  assert.match(emitC(program, { pointerWidth: 32 }), /_Static_assert\(SIZE_MAX == UINT32_MAX/u);
});

await test("C rejects a usize literal that does not fit a 32-bit target", () => {
  const program = toLtir("fn big(): return usize := return `4294967296`\nfn main(): return () := return ()", "ltir");
  assert.doesNotThrow(() => emitC(program));
  assert.throws(() => emitC(program, { pointerWidth: 32 }), /does not fit usize on a 32-bit target/u);
});

await test("C rejects mixed sums with an undecided representation while the checker accepts them", () => {
  const program = toLtir("fn discard(x: String | i64): return () := let _ = drop x in return ()\nfn main(): return () := let _ = discard({ `hello` : String }) in discard({ `7` : i64 })", "ltir");
  assert.throws(() => emitC(program), /C representation of \(String \| i64\) is undecided/u);
});

await test("compatible native tail calls retain the musttail annotation", () => {
  const program = toLtir("fn second(x: String): return String := return x\nfn first(x: String): return String := second(x)\nfn main(): return () := return ()", "ltir");
  assert.match(emitC(program), /LUMO_MUSTTAIL return/u);
});

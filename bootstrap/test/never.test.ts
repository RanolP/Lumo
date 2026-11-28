import assert from "node:assert/strict";
import { checked } from "./program.ts";
import { test } from "node:test";

const exc = "cap Exc { `raise`: fn (String) -> return ! }\n";

// Regression: a value of type ! (the result of performing a cap op declared `return !`) fits every value type; nothing else fits !.
await test("a value bound from a return ! computation is accepted where Int is expected", () => {
  checked(`${exc}fn f {Exc} (): return Int := let x = perform Exc\`raise\`(\`e\`) in return x`);
});

await test("returning a String where return ! is expected is a type error that spells the type as !", () => {
  assert.throws(() => { checked("fn f (s: String): return ! := return s"); }, /type mismatch: expected return !, found return String/u);
});

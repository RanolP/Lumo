// What a proof's error lists as known names nothing the source cannot say (lumo.typ, 증명할 것): no value the compiler
// Made, and no later one of a name.
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const range = "struct Range { from: u8, to: u8 } where from <= to\nstruct Pair { inner: Range }\n";

const report = (source: string): string => {
  try {
    linkLmir([{ name: "demo", package: "demo", source: `${source}\nfn main(): i32 = 1\n` }, { name: "core", package: "core", source: core }], "demo");
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.message;
  }
  return assert.fail(`proved: ${source}`);
};

// Each program fails to prove an ensures or a where.
const programs: readonly string[] = [
  `${range}fn bump(mut a: u8): () = { a = 200; }\nfn f(mut p: Pair): () = { bump(mut p.inner.from); }`,
  `${range}fn f(mut p: Pair, high: Bool): () = { if high { p.inner.from = 255; } else {}; }`,
  `${range}fn f(mut r: Range): () = { r.from = 200; r.from = 201; }`,
  "fn f(mut y: u8): u8 ensures return < 5 = if y < 5 { y = 100; y } else { 0 }",
  "fn next(mut x: u8): u8 = { x = 1; x }\nfn f(): u8 ensures return === 0 = { let mut a = 0; let first = next(mut a); first }",
  "fn next(x: u8): u8 = x\nfn f(n: u8): u8 ensures return === 0 = { let y = next(n); y }",
  "fn f(x: u8): u8 ensures return === 0 = { let x = x + 1; let x = x + 1; x }",
  "fn f(n: u8): u8 ensures return === 0 = { let g = fn(): u8 = n; n }",
  "cap C { fn g(): u8; }\nfn f(): u8 ensures return === 0 = { with C { fn g(): u8 = 1; }; C.g() }",
  "fn f(n: u8): u8 ensures return === 0 = { let y = match n { 0 => 1, m => m }; y }",
  "fn f(n: u8): u8 ensures return === 0 = n / 2",
];

await test("an ensures or where error lists no value the source cannot say", () => {
  for (const source of programs) {
    const message = report(source);
    const known = message.slice(message.indexOf("known there:") + "known there:".length);
    assert.ok(message.includes("known there:"), message);
    // A later value of a name is printed with primes, and a call's or a construct's result by a word not called there.
    assert.doesNotMatch(known, /'|\b(?:next|bump|g|closure|call|with|match|result|value|abort|field|element)\b(?![([])|core [/%]/u, `${source}\n${message}`);
  }
});

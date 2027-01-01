// A call gives the type parameters its fn writes their arguments (lumo.typ, 타입 인자).
import { checked, onBoth } from "./both-targets.ts";
import assert from "node:assert/strict";
import { lumo } from "./lumo.ts";
import { readCoreModules } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

const own = "struct S { n: i32 } struct B[T] { v: T } impl[T] B[T] { fn new(v: T): Self = B { v: v }; fn keep[U](self: Self, u: U): U = u; } cap Of { fn of(): Self; } impl i32: Of { fn of(): i32 = 1; } ";
const typeArguments: readonly (readonly [string, RegExp])[] = [
  ["fn f(): u8 = { let b = B.new(1); b.keep[u8, i32](1) }", /the fn called takes 1 type argument\(s\): U/u],
  ["fn f(): u8 = { let b = B.new(1); b.keep[i32](1u8) }", /type mismatch/u],
  ["fn f(): i32 = { let b = B.new[i32](1); b.v }", /the fn called writes no type parameters of its own, so it takes no type arguments; those of its type come from the place/u],
  ["fn f(): i32 = Of.of[i32]()", /Of\.of is an operation, which takes no type arguments; name its type before the dot/u],
  ["fn f(): Option[i32] = Option.some[i32](1)", /some is a variant, which takes no type arguments/u],
  ["fn f(v: Vec[S]): i32 = v[0](1)", /\[…\] before a call's \( holds type arguments; to call an element write \(v\[0\]\)\(x\)/u],
  ["fn f(v: Vec[S], i: usize): i32 = v[i](1)", /and Vec\[S\] is no fn; to call an element write \(v\[i\]\)\(x\)/u],
];

await test("a call's type arguments give the type parameters its fn writes", async () => {
  const core = await readCoreModules();
  for (const [source, message] of typeArguments) { assert.throws(() => toLtir(`${own}${source}`, "lumo", { core }), { message }, source); }
});

// The program ends with 0 when every call gave what its type arguments say.
await onBoth("calls with type arguments", async (target) => {
  const { stdout, stderr } = await lumo(["run", "--target", target, `${import.meta.dirname}/fixtures/type-arguments/calls.lumo`], checked);
  assert.equal(stdout, "");
  if (target === "c") { assert.match(stderr, /^lumo: 0 live objects\n$/u); }
});

// Types are made once for each spelling, and types that are one type have one canonical form.
import { assignable, sameType } from "#src/types/equivalence.ts";
import type { Aliases } from "#src/types/declarations.ts";
import type { Type } from "#src/syntax.ts";
import assert from "node:assert/strict";
import { canonical } from "#src/types/normalize.ts";
import { describe } from "#src/types/describe.ts";
import { parse } from "#src/parse.ts";
import { test } from "node:test";

const aliases: Aliases = new Map();
// The type as LTIR writes it.
const type = (written: string): Type => {
  const declaration = parse(`type T = ${written}`).declarations.at(0);
  assert.ok(declaration?.kind === "typeDeclaration");
  return declaration.body;
};
const one = (left: string, right: string): boolean => {
  const [first, second] = [type(left), type(right)];
  const same = sameType(aliases, first, second);
  assert.equal(canonical(aliases, first) === canonical(aliases, second), same);
  return same;
};

await test("a type written twice is one object", () => {
  assert.equal(type("(i64, thunk return () at {c})"), type("(i64,   thunk return () at {c})"));
  assert.notEqual(type("i64"), type("i32"));
});

await test("the names binders have do not tell types apart, and the names of what is free do", () => {
  assert.ok(one("mu l. `nil` | (`cons`, i32, l)", "mu k. `nil` | (`cons`, i32, k)"));
  assert.ok(!one("mu l. `nil` | (`cons`, i32, l)", "mu l. `nil` | (`cons`, i64, l)"));
  // The inner type holds the outer in one, and itself in the other.
  assert.ok(one("mu l. (`o`, mu k. (`i`, l, k))", "mu a. (`o`, mu b. (`i`, a, b))"));
  assert.ok(!one("mu l. (`o`, mu k. (`i`, l, k))", "mu l. (`o`, mu k. (`i`, k, l))"));
  assert.ok(!one("mu l. (`cons`, T, l)", "mu l. (`cons`, U, l)"));
  assert.ok(one("thunk forall A, B. fn (A, B) -> return A", "thunk forall X, Y. fn (X, Y) -> return X"));
  assert.ok(!one("thunk forall A, B. fn (A, B) -> return A", "thunk forall A, B. fn (B, A) -> return A"));
});

await test("a parameter's name binds the captures after it, and a free value's name stays", () => {
  assert.ok(one("fn (v: i32) -> return thunk return () at {v}", "fn (w: i32) -> return thunk return () at {w}"));
  assert.ok(!one("fn (v: i32) -> return thunk return () at {v}", "fn (v: i32) -> return thunk return () at {w}"));
  // LMIR numbers its values, as in `%1`.
  for (const free of ["%0", "%1", "%2"]) { assert.ok(!one("fn (v: i32) -> return thunk return () at {v}", `fn (v: i32) -> return thunk return () at {${free}}`)); }
});

await test("a capture set is a set", () => {
  assert.ok(one("thunk return () at {a, b}", "thunk return () at {b, a, b}"));
  assert.ok(!one("thunk return () at {a}", "thunk return () at {a, b}"));
});

await test("labels are no part of a type, and each spelling keeps its own", () => {
  const [left, right] = ["(`p`, `x`: i32)", "(`p`, `left`: i32)"];
  assert.ok(one(left, right));
  assert.deepEqual([left, right].map((written) => { const tuple = type(written); return tuple.kind === "tuple" ? tuple.labels : undefined; }), [[undefined, "x"], [undefined, "left"]]);
});

await test("an alias is the type it stands for, and keeps its name where it is written", () => {
  const pairs: Aliases = new Map([["Pair", { parameters: [{ name: "A" }], body: type("(A, A)") }]]);
  assert.ok(sameType(pairs, type("Pair[i32]"), type("(i32, i32)")));
  assert.equal(describe(type("Pair[i32]")), "Pair[i32]");
});

await test("a type is assignable to itself, and a wider one is not to a narrower", () => {
  for (const written of ["`a` | `b`", "mu l. `nil` | (`cons`, i32, l)", "thunk return () at {c}"]) { assert.ok(assignable(aliases, type(written), type(written))); }
  assert.ok(assignable(aliases, type("`a`"), type("`a` | `b`")));
  assert.ok(!assignable(aliases, type("`a` | `b`"), type("`a`")));
});

// A fact holds only where the run has met it (lumo.typ, 아는 사실): what an or-pattern binds, what a body that runs later
// Knows, the order parts of an expression run in, and which fns are core's.
import assert from "node:assert/strict";
import { linkLmir } from "#src/link.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const link = (source: string): void => {
  linkLmir([{ name: "demo", package: "demo", source: `${source}\nfn main(): i32 = 1\n` }, { name: "core", package: "core", source: core }], "demo");
};
const rejected = (source: string): void => {
  assert.throws(() => { link(source); }, /(?:ensures|the where of \w+).* is not (?:established|decided)/u, source);
};

const pair = (ensures: string, arms: string): string => `fn f(p: (i32, i32)): i32 ensures ${ensures} = match p { ${arms} }`;
const either = "(1, x) | (x, 2) => x, _ => p.0";
const guarded = "(x, _) | (_, x) if x == 2 => x, (a, _) => a";

await test("an or-pattern binds what its first alternative that is taken binds", () => {
  rejected(pair("p.1 === 2 -> return === p.0", either));
  for (const name of ["field", "element"]) { rejected(pair("return === p.0", `(1, ${name}) | (${name}, 2) => ${name}, _ => p.0`)); }
  rejected(pair("return === p.0", guarded));
  rejected(pair("return === 2 -> p.0 === 2", "(x, _) | (_, x) if x == 2 => 2, (a, _) => a"));
  rejected("fn f(p: ((i32, i32), i32)): i32 ensures return === p.1 = match p { ((1, x) | (x, 1), _) | ((_, _), x) => x }");
});

await test("an or-pattern's name is the part that was matched", () => {
  link(pair("p.0 === 1 -> return === p.1", either));
  link(pair("p.0 != 1 && p.1 === 2 -> return === p.0", either));
  link(pair("p.0 === 2 || p.1 === 2 -> return === 2", guarded));
  link(pair("p.1 === 2 -> return === 2", "(x, _) | (_, x) if x == 2 => 2, (a, _) => a"));
  link("fn f(p: ((i32, i32), i32)): i32 ensures p.0.0 === 1 -> return === p.0.1 = match p { ((1, x) | (x, 1), _) | ((_, _), x) => x }");
});

await test("a name an or-pattern binds is broken when a part of it may be", () => {
  const types = "struct Range { from: u8, to: u8 } where from <= to\nstruct Pair { inner: Range, n: u8 }\n";
  const matched = "match p { Pair { inner, n: 0 } | Pair { inner, .. } => inner.from <= inner.to }";
  rejected(`${types}fn f(mut p: Pair): Bool ensures return = { p.inner.from = 255; let ok = ${matched}; p.inner.from = 0; ok }`);
  link(`${types}fn f(p: Pair): Bool ensures return = ${matched}`);
});

const ranged = "struct Range { from: i32, to: i32 } where from <= to\nfn get(r: Range): i32 ensures return === 1 = if r.from <= r.to { 1 } else { 0 }\nfn die(): ! = die()\n";

await test("a with's fn knows only what held before the with", () => {
  rejected(`${ranged}cap Stop { fn! stop(): !; }\nfn run(n: i32): i32 = { with Stop { fn! stop(): ! = abort get(Range { from: n, to: 10 }) + 100; }; if n > 0 { Stop.stop() } else { () }; if n <= 10 { () } else { die() }; 5 }`);
  const peek = "cap Peek { fn dead(): i32; fn peek(): i32; }\n";
  rejected(`${ranged}${peek}fn run(n: i32): i32 = { with Peek { fn dead(): i32 = die(); fn peek(): i32 = get(Range { from: n, to: 10 }); }; Peek.peek() }`);
  link(`${ranged}${peek}fn run(n: i32): i32 = { if n <= 10 { () } else { die() }; with Peek { fn dead(): i32 = die(); fn peek(): i32 = get(Range { from: n, to: 10 }); }; Peek.peek() }`);
});

await test("a with's fn knows nothing of a name the fn assigns", () => {
  const cap = "cap C { fn g(): i32; }\n";
  rejected(`${ranged}${cap}fn f(mut r: Range): i32 = { with C { fn g(): i32 = get(r); }; r.from = 100; let y = C.g(); r.from = 0; r.to = 100; y }`);
  rejected(`${ranged}${cap}fn f(mut n: i32): i32 = { if n <= 10 { () } else { die() }; with C { fn g(): i32 = get(Range { from: n, to: 10 }); }; n = 20; C.g() }`);
  link(`${ranged}${cap}fn f(mut r: Range): i32 = { with C { fn g(): i32 = get(r); }; C.g() }`);
});

await test("what runs first knows nothing of what runs after it", () => {
  rejected(`${ranged}struct S { a: i32, b: i32 }\nfn run(n: i32): i32 = { let s = S { b: get(Range { from: n, to: 10 }), a: if n <= 10 { 0 } else { die() } }; s.b }`);
  link(`${ranged}struct S { a: i32, b: i32 }\nfn run(n: i32): i32 = { let s = S { b: if n <= 10 { 0 } else { die() }, a: get(Range { from: n, to: 10 }) }; s.b }`);
});

await test("a local is not core's fn for having its LTIR name", () => {
  rejected("fn f(b: Bool, _L4core3not: fn(Bool) -> Bool): Bool ensures return === !b = _L4core3not(b)");
});

await test("a where error names the value and where it was last assigned, and no compiler's value", () => {
  const source = "struct Range { from: u8, to: u8 } where from <= to\nstruct Pair { inner: Range }\nfn shift(mut p: Pair, high: Bool): () = {\n  if high { p.inner.from = 255; } else {};\n}";
  assert.throws(() => { link(source); }, /not established for p\.inner, which leaves at 3:1 and was last assigned at 4:28; known there:\n {4}p\.inner\.from <= p\.inner\.to$/u);
});

await test("true contracts over or-patterns that bind a name are proved", () => {
  link(pair("return >= 0", "(0, x) | (x, 0) if x > 0 => x, (1, x) | (x, 1) if x > 0 => x, (2, x) | (x, 2) if x > 0 => x, _ => 0"));
  link(pair("return === p.0 || return === 0", "(x, 0) | (x, 1) | (x, 2) | (x, 3) | (x, 4) | (x, 5) => x, _ => 0"));
});

// Five matches of four alternatives each, one inside the next: more readings than each alternative is given its own, so
// Those of the innermost share one.
const deep = (ensures: string, innermost: string, otherwise: (outer: string) => string): string => {
  let body = innermost;
  for (const [name, outer] of [["d", "x"], ["c", "x"], ["b", "x"], ["a", "x"]]) {
    body = `match ${name} { (0, x) | (x, 0) | (1, x) | (x, 1) if x > 0 => ${body}, _ => ${otherwise(outer)} }`;
  }
  return `fn die(): ! = die()\nfn f(a: (i32, i32), b: (i32, i32), c: (i32, i32), d: (i32, i32), e: (i32, i32)): i32 ensures ${ensures} = ${body}`;
};

await test("an or-pattern nested too deep to read each alternative apart binds what the taken one binds", () => {
  link(deep("return >= 0", "match e { (0, y) | (y, 0) | (1, y) | (y, 1) if y > 0 => y, _ => 0 }", () => "0"));
  const second = "match e { (1, y) | (y, 2) => y, _ => die() }";
  assert.throws(() => { link(deep("e.1 === 2 -> return === e.0", second, () => "die()")); }, /ensures is not established/u);
});

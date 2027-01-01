// A struct's where (lumo.typ, where의 증명): it may be broken between assignments, is proved where a value leaves, and a
// Value that may be broken gives no fact.
import assert from "node:assert/strict";
import { linkLmir } from "./linking.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = await readCore();
const types = "struct Range { from: u8, to: u8 } where from <= to\nstruct Pair { inner: Range, n: u8 }\n";
const broken = "Range { from: 2, to: 1 }";
// A recursive fn that writes its parameter first.
const recursive = (first: string): string => `fn f(mut r: Range, n: u8): Bool = if n == 0 { ${first} let ok = n == 0; ok } else { f(mut r, n - 1) }`;
const link = (source: string): void => {
  linkLmir([{ name: "demo", package: "demo", source: `${types}${source}\nfn main(): i32 = 1\n` }, { name: "core", package: "core", source: core }], "demo");
};
const unmet = (source: string): void => {
  assert.throws(() => { link(source); }, /the where of \w+ is not (?:established|decided)/u, source);
};
// The ensures holds only if the broken value's where is taken as a fact.
const unlent = (source: string): void => {
  assert.throws(() => { link(source); }, /ensures is not (?:established|decided)/u, source);
};

await test("assignments may break a where that holds again when the value leaves", () => {
  link("fn f(mut p: Pair): () = { p.inner.from = 255; p.inner.to = 255; }");
  link("fn f(mut p: Pair, x: u8): () = { p.inner.from = 255; p.n = x; p.inner.to = 255; }");
  link("fn f(mut r: Range, x: Bool): () = { if x { r.from = 255; } else {}; r.from = 0; }");
  link("fn f(mut p: Pair, x: Bool): () = { match x { Bool.true => { p.inner.from = 255; }, Bool.false => { p.inner.to = 0; } }; p.inner.from = 0; p.inner.to = 0; }");
  link("fn f(mut p: Pair, x: Bool): () = { if x { p.inner.from = 255; } else {}; p.inner = Range { from: 1, to: 2 }; }");
  // The parts an assignment left alone keep what was known of them.
  link("fn g(r: Range): u8 = 1\nstruct Two { a: Range, b: Range }\nfn f(mut t: Two): u8 = { t.a.from = 255; t.a.to = 255; g(t.b) }");
});

await test("a broken struct inside another is checked wherever the outer one leaves", () => {
  const inner = "p.inner.from = 255;";
  unmet(`fn f(mut p: Pair): () = { ${inner} }`);
  unmet(`fn g(p: Pair): u8 = 1\nfn f(mut p: Pair): () = { ${inner} let x = g(p); p.inner.from = 0; }`);
  unmet(`fn g[T](t: T): u8 = 1\nfn f(mut p: Pair): () = { ${inner} let x = g(p); p.inner.from = 0; }`);
  unmet(`fn f(mut p: Pair): Option[Pair] = { ${inner} let o = Option.some(p); p.inner.from = 0; o }`);
  unmet(`fn f(mut p: Pair): (Pair, u8) = { ${inner} let t = (p, 1); p.inner.from = 0; t }`);
  unmet(`struct Three { pair: Pair }\nfn f(mut p: Pair): Three = { ${inner} let t = Three { pair: p }; p.inner.from = 0; t }`);
  unmet(`fn f(mut p: Pair): () = { ${inner} let q = p; let g = fn(): u8 = q.n; p.inner.from = 0; }`);
  unmet(`fn f(p: Pair): u8 = { let q = p; q.n }\nfn h(): u8 = f(Pair { inner: ${broken}, n: 1 })`);
});

await test("a broken value is checked through copies, joins, recursion, handlers and aborts", () => {
  unmet("fn f(mut r: Range): Range = { r.from = 255; let q = r; r.from = 0; q }");
  unmet("fn f(mut r: Range, x: Bool): () = { if x { r.from = 255; } else {}; }");
  unmet("fn f(mut p: Pair, x: Bool): () = { if x { p.inner.from = 255; } else {}; }");
  unmet("fn f(mut p: Pair, n: u8): () = { p.inner.from = 255; if n > 0 { f(mut p, n - 1); } else {}; p.inner.from = 0; }");
  unmet("cap C { fn g(x: i32): u8; }\nfn f(mut r: Range): u8 = { r.from = 255; with C { fn g(x: i32): u8 = r.from; }; let y = C.g(1); r.from = 0; y }");
  unmet("cap C { fn g(x: i32): u8; }\nfn f(mut p: Pair): () = { with C { fn g(x: i32): u8 = 1; }; p.inner.from = 255; }");
  // An abort leaves r as it was before the with: broken.
  unmet("fn g{Raise[u8]}(): () = Raise.raise(1)\nfn f(mut r: Range): () = { r.from = 255; with Raise[u8] abort () { fn! raise(e: u8): ! = abort (); }; g(); r.from = 0; }");
});

await test("a value that may be broken gives no where as a fact", () => {
  const read = "let ok = r.from <= r.to;";
  unlent(`fn f(mut r: Range): Bool ensures return = { r.from = 255; ${read} r.from = 0; ok }`);
  unlent(`fn f(mut r: Range): Bool ensures return = { r.from = 255; let q = r; let ok = q.from <= q.to; r.from = 0; ok }`);
  unlent(`fn f(mut r: Range, x: Bool): Bool ensures return = { if x { r.from = 255; } else {}; ${read} r.from = 0; ok }`);
  unlent("fn f(mut p: Pair): Bool ensures return = { p.inner.from = 255; let i = p.inner; let ok = i.from <= i.to; p.inner.from = 0; ok }");
  unlent("fn f(mut p: Pair, x: Bool): Bool ensures return = { if x { p.inner.from = 255; } else {}; let ok = match p { Pair { inner, n } => inner.from <= inner.to }; p.inner.from = 0; ok }");
  unlent(`fn f(): Bool ensures return = { let r = ${broken}; ${read} ok }`);
  unlent(`fn f(x: Bool): Bool ensures return = { let r = if x { ${broken} } else { Range { from: 1, to: 2 } }; ${read} ok }`);
});

await test("a cap operation's result that holds a where struct is refused", () => {
  assert.throws(() => { link("cap Source { fn get(): Pair; }\nfn f{Source}(): u8 = Source.get().n"); }, /cannot be checked yet/u);
});

await test("a closure capture checks a value that may be broken", () => {
  unmet("fn f(mut r: Range): () = { r.from = 255; let q = r; let g = fn(): u8 = q.from; r.from = 0; }");
  unmet("fn f(mut p: Pair): () = { p.inner.from = 255; let q = p; let g = fn(): u8 = q.inner.from; p.inner.from = 0; }");
  unmet("fn f(mut p: Pair): () = { p.inner.from = 255; let q = p; let g = fn(): u8 = { let h = fn(): u8 = q.n; 1 }; p.inner.from = 0; }");
  unmet(`fn f(): u8 = { let r = ${broken}; let g = fn(): Bool = r.from <= r.to; 1 }`);
});

// A body read once for each alternative of an or-pattern around it.
const readTwice = (body: string): string => `fn f(p: (i32, i32)): u8 = match p { (1, x) | (x, 1) => { ${body} }, _ => 0 }`;

await test("a local of a closure or a with's fn is not captured when its arm is read again", () => {
  const local = `let r = ${broken}; let n = r.from; 1`;
  link(readTwice(`let g = fn(): u8 = { ${local} }; 1`));
  link(readTwice(`let g = fn(): u8 = { let h = fn(): u8 = { ${local} }; 1 }; 1`));
  link(`cap C { fn g(): u8; }\n${readTwice(`with C { fn g(): u8 = { ${local} }; }; C.g()`)}`);
  unmet(readTwice(`let r = ${broken}; let g = fn(): u8 = r.from; 1`));
  unmet(`cap C { fn g(): u8; }\n${readTwice(`let r = ${broken}; with C { fn g(): u8 = r.from; }; C.g()`)}`);
});

await test("a field read of an outer struct gives no broken where, and is checked where it leaves", () => {
  const read = "let ok = p.inner.from <= p.inner.to;";
  unlent(`fn f(mut p: Pair): Bool ensures return = { p.inner.from = 255; ${read} p.inner.from = 0; ok }`);
  unlent("fn f(mut p: Pair): Bool ensures return = { p.inner.from = 255; let q = p; let ok = q.inner.from <= q.inner.to; p.inner.from = 0; ok }");
  unlent("struct Three { pair: Pair }\nfn f(mut t: Three): Bool ensures return = { t.pair.inner.from = 255; let ok = t.pair.inner.from <= t.pair.inner.to; t.pair.inner.from = 0; ok }");
  unlent(`fn f(mut p: Pair): Bool ensures return = { p.inner = ${broken}; ${read} p.inner.from = 0; ok }`);
  unmet("fn g(r: Range): u8 = 1\nfn f(mut p: Pair): () = { p.inner.from = 255; let x = g(p.inner); p.inner.from = 0; }");
  unmet("fn f(mut p: Pair): Range = { p.inner.from = 255; let i = p.inner; p.inner.from = 0; i }");
});

// Lumo has no loop: recursion is how a program repeats.
await test("a recursive call takes no broken value and makes none lend its where", () => {
  const spin = "fn spin(n: u8): () = if n == 0 { () } else { spin(n - 1) }\n";
  unmet("fn f(mut r: Range, n: u8): () = { if n > 0 { r.from = 255; f(mut r, n - 1); } else {}; r.from = 0; }");
  unlent(`${spin}fn f(mut r: Range): Bool ensures return = { r.from = 255; spin(3); let ok = r.from <= r.to; r.from = 0; ok }`);
  unlent(`fn f(n: u8): Bool ensures return = if n == 0 { let r = ${broken}; r.from <= r.to } else { f(n - 1) }`);
  unlent("fn f(mut r: Range, n: u8): Bool ensures return = if n == 0 { r.from = 255; let ok = r.from <= r.to; r.from = 0; ok } else { f(mut r, n - 1) }");
});

await test("a value that is whole again costs the prover nothing later", () => {
  link(recursive("r.from = 0; r.from = 0;"));
  link(recursive("r.from = 255; r.from = 0;"));
});

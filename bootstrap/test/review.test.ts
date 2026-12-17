import { checked, run } from "./program.ts";
import type { Capabilities } from "./program.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const countdownLoop = (): Capabilities => ({ Loop: { next: (_capabilities: () => Capabilities, value: string): [string, string] | [string] => value === "0" ? ["done"] : ["again", String(Number(value) - 1)] } });

await test("a join body result cannot be hidden by a jump", () => {
  assert.throws(() =>{  checked("fn main (): return `b` := with { j = join (y: `a`) := return y } in jump j(`a`)"); }, /type mismatch/u);
});

await test("alias substitution avoids capture and forall comparison is alpha-equivalent", async () => {
  const source = `type K[A] = forall B. fn (B) -> return A
fn use[A](k: thunk K[A]): return A := { force k }[\`b\`](\`b\`)
fn main (): return i64 := use[i64](thunk fn[X](x: X): return i64 := let _ = drop x in return \`5\`)`;
  const expected = 5n;
  assert.equal(await run(source), expected);
});

await test("jumps are tail-only and cannot be captured by closures", () => {
  assert.throws(() =>{  checked("fn main (): return `x` := with { j = join (v: `x`) := return v } in let r = jump j(`x`) in return r"); }, /tail position/u);
  assert.throws(() =>{  checked("fn main (): return `x` := with { j = join (v: `x`) := return v } in let f = return thunk fn(): return `x` := jump j(`x`) in {force f}()"); }, /unknown join point/u);
});

// A jump's tail position is measured from the with that binds its join (ltir.typ, jump), so that with may itself sit in a
// Let's value; a jump in a let's value inside it is still rejected.
await test("a join bound in a let's value is jumped to from that with's tail position", async () => {
  assert.equal(await run("fn main (): return `x` := let y = with { j = join (v: `x`) := return v } in jump j(`x`) in return y"), "x");
  assert.throws(() =>{  checked("fn main (): return `x` := let y = with { j = join (v: `x`) := return v } in let r = jump j(`x`) in return r in return y"); }, /tail position/u);
  assert.throws(() =>{  checked("fn main (): return `x` := with { j = join (v: `x`) := return v } in let r = with { k = join () := jump j(`x`) } in jump k() in return r"); }, /tail position/u);
});

await test("a let initializer reads the outer binding", async () => {
  assert.equal(await run("fn id(x: `a`): return `a` := return x\nfn main (): return `a` := let x = return `a` in let y = id(x) in return y"), "a");
});

await test("loop pattern bindings do not collide with loop parameters", async () => {
  const source = `cap Loop { \`next\`: fn (i64) -> return Step }
type Step = (\`again\`, i64) | (\`done\`)
fn main {Loop} (): return () := with { loop = join (n: i64) := let step = perform Loop\`next\`(n) in step match { case (\`again\`, next) => jump loop(next), case (\`done\`) => return () } } in jump loop(\`3\`)`;
  assert.deepEqual(await run(source, countdownLoop), []);
});

await test("plain bundles are ordinary values", async () => {
  const source = "fn main (): return String := let b = return thunk bundle { `get`: fn(): return String := return `ok` } in {force b}`get`()";
  assert.equal(await run(source), "ok");
});

await test("parentheses always form tuples and braces group a forced BundleApp target", async () => {
  const bad = "fn main (): return String := let e = return thunk bundle { `get`: fn(): return String := return `ok` } in (force e)`get`()";
  assert.throws(() =>{  checked(bad); }, /expected a value for a tuple item, found a computation/u);
  const good = "fn main (): return String := let e = return thunk bundle { `get`: fn(): return String := return `ok` } in {force e}`get`()";
  assert.equal(await run(good), "ok");
});

await test("reserved and generated-prefix user names are mangled", async () => {
  const source = "fn main (): return `b` := let class = return () in let _ = drop class in let Array = return (`a`, `b`) in Array match { case (a, b) => let _ = drop a in return b }";
  assert.equal(await run(source), "b");
});

await test("tail jumps under with expressions stay stack-safe", async () => {
  const source = "fn main (): return `done` := with { loop = join (flag: `go` | `stop`) := flag match { case `go` => with { {} = handler[`done`] {} } in jump loop(`stop`), case `stop` => return `done` } } in jump loop(`go`)";
  assert.equal(await run(source), "done");
});

await test("recursive joins reject linear free-variable captures", () => {
  const source = "fn main (): return () := let x = return () in with { loop = join (n: i64) := let _ = drop n in let _ = drop x in return () } in jump loop(`1`)";
  assert.throws(() =>{  checked(source); }, /pass it as a join parameter/u);
});

await test("dup after drop is rejected in evaluation order", () => {
  assert.throws(() =>{  checked("fn main (): return () := let x = return () in let _ = drop x in let y = dup x in let _ = drop y in return ()"); }, /after it was consumed/u);
});

await test("an unannotated thunk join gets its body result type", () => {
  const source = "fn main (): return `b` := force { thunk { with { j = join (y: `a`) := return y } in jump j(`a`) } : thunk return `b` }";
  assert.throws(() =>{  checked(source); }, /expected thunk return `b`, found thunk return `a`/u);
});

await test("digit-leading top-level names use string export names", async () => {
  assert.deepEqual(await run("fn 1f (): return () := return ()\nfn main (): return () := 1f()"), []);
});

await test("closure bodies preserve consumption order", () => {
  const source = "fn main (): return () := force thunk { let x = return () in let _ = drop x in let y = dup x in let _ = drop y in return () }";
  assert.throws(() =>{  checked(source); }, /duplicated after it was consumed/u);
});

await test("joins of one with block see each other", async () => {
  const source = "fn main (): return i64 := with { first = join (n: i64) := jump second(n), second = join (n: i64) := return n } in jump first(`7`)";
  const expected = 7n;
  assert.equal(await run(source), expected);
});

await test("join parameters do not affect names in the in-part", async () => {
  const source = "fn main (): return i64 := let n = return `3` in with { loop = join (current: i64) := return current } in jump loop(n)";
  const expected = 3n;
  assert.equal(await run(source), expected);
});

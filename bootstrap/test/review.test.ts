import assert from "node:assert/strict";
import test from "node:test";
import { check } from "../src/check.ts";
import { emit } from "../src/emit.ts";
import { parse } from "../src/parse.ts";
import { io } from "../runtime/io.ts";

const effectType = "thunk bundle { `print`: (String) -> return () }";

const checked = (source: string): void => check(parse(source));

const run = async (source: string, effects: object = io): Promise<unknown> => {
  const program = parse(source);
  check(program);
  const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (argument: object) => unknown };
  return module.main(effects);
};

test("finding 1: a join body result cannot be hidden by a jump", () => {
  assert.throws(() => checked(`fn main(io: ${effectType}): return \`b\` := let _ = drop io in join j(y: \`a\`) := return y in jump j(\`a\`)`), /type mismatch/u);
});

test("finding 2: alias substitution avoids capture and forall comparison is alpha-equivalent", async () => {
  const source = `type K[B] = forall A. (A) -> return B
fn use[A](k: thunk K[A]): return A := { force k }[\`b\`](\`b\`)
fn main(io: ${effectType}): return Int := let _ = drop io in use[Int](thunk fn[X](x: X): return Int := let _ = drop x in return \`5\`)`;
  assert.equal(await run(source), "5");
});

test("finding 3: jumps are tail-only and cannot be captured by closures", () => {
  const nonTail = `fn main(io: ${effectType}): return \`x\` := let _ = drop io in join j(v: \`x\`) := return v in let r = jump j(\`x\`) in return r`;
  const captured = `fn main(io: ${effectType}): return \`x\` := let _ = drop io in join j(v: \`x\`) := return v in let f = fn(): return \`x\` := jump j(\`x\`) in f()`;
  assert.throws(() => checked(nonTail));
  assert.throws(() => checked(captured), /unknown join point/u);
});

test("finding 4: a shadowing let initializer reads the outer binding", async () => {
  assert.equal(await run(`fn id(x: \`a\`): return \`a\` := return x
fn main(io: ${effectType}): return \`a\` := let _ = drop io in let x = \`a\` in let x = id(x) in return x`), "a");
});

test("finding 5: loop pattern bindings do not collide with loop parameters", async () => {
  const effects = () => ({ next: (value: string): [string, string] | [string] => value === "0" ? ["done"] : ["again", String(Number(value) - 1)], print: () => [] });
  const source = `type Step = (\`again\`, Int) | (\`done\`)
fn main(io: thunk bundle { \`print\`: (String) -> return (), \`next\`: (Int) -> return Step }): return () := join loop(effects: thunk bundle { \`print\`: (String) -> return (), \`next\`: (Int) -> return Step }, n: Int) := let _ = dup effects in let step = effects\`next\`(n) in step match { case (\`again\`, n) => jump loop(effects, n), case (\`done\`) => let _ = drop effects in return () } in jump loop(io, \`3\`)`;
  assert.deepEqual(await run(source, effects), []);
});

test("finding 6: a shadowing handle evaluates its base before binding the new handle", async () => {
  const source = `fn main(io: ${effectType}): return String := let _ = drop io in handle h = bundle { \`a\`: fn(v: String): return String := return v } in handle h = h and bundle { \`b\`: fn(v: String): return String := return v } in h\`a\`(\`x\`)`;
  assert.equal(await run(source), "x");
});

test("finding 7: bundle access and handle extension require thunked bundles", () => {
  assert.throws(() => checked(`fn main(io: ${effectType}): return String := let _ = drop io in let b = bundle { \`a\`: fn(v: String): return String := return v } in b\`a\`(\`x\`)`));
  assert.throws(() => checked(`fn main(io: ${effectType}): return () := let _ = drop io in handle h = { bundle { \`a\`: fn(): return () := return () } : bundle { \`a\`: () -> return () } } and bundle { \`b\`: fn(): return () := return () } in return ()`), /thunk of a bundle/u);
});

test("finding 8: reserved, built-in, and generated-prefix user names are mangled", async () => {
  const source = `fn main(io: ${effectType}): return \`b\` := let _ = drop io in let class = () in let _ = drop class in let Array = (\`a\`, \`b\`) in let Symbol = () in let _ = drop Symbol in let Error = () in let _ = drop Error in let __ltir_value_0 = () in let _ = drop __ltir_value_0 in Array match { case (a, b) => let _ = drop a in return b }`;
  assert.equal(await run(source), "b");
});

test("finding 9: effect bundles cannot escape through returns or unions", () => {
  assert.throws(() => checked(`fn main(io: ${effectType}): return ${effectType} := return io`), /only allowed as thunked parameter types/u);
  assert.throws(() => checked(`fn main(io: ${effectType}): return () := let _ = drop io in let g = handle h = bundle { \`a\`: fn(): return () := abort () } in { return h : return () | thunk bundle { \`a\`: () -> return () } } in g match { case () => return (), case k => k\`a\`() }`), /cannot escape/u);
});

test("finding 10: tail jumps under nested joins, handles, and assertions stay stack-safe", async () => {
  const effects = () => ({ next: (value: string): [string, string] | [string] => value === "0" ? ["done"] : ["again", String(Number(value) - 1)], print: () => [] });
  const bundle = "thunk bundle { `print`: (String) -> return (), `next`: (Int) -> return Step }";
  const source = `type Step = (\`again\`, Int) | (\`done\`)
fn main(io: ${bundle}): return () := join outer(effects: ${bundle}, n: Int) := let _ = dup effects in let step = effects\`next\`(n) in step match { case (\`again\`, m) => join inner(e2: ${bundle}, k: Int) := handle h = bundle { \`noop\`: fn(): return () := return () } in let _ = drop h in { jump outer(e2, k) : return () } in jump inner(effects, m), case (\`done\`) => let _ = drop effects in return () } in jump outer(io, \`100000\`)`;
  assert.deepEqual(await run(source, effects), []);
});

test("finding 11: recursive joins reject linear free-variable captures", () => {
  const source = `type Step = (\`again\`, Int) | (\`done\`)
fn main(io: thunk bundle { \`print\`: (String) -> return (), \`next\`: (Int) -> return Step }): return () := join loop(n: Int) := let step = io\`next\`(n) in step match { case (\`again\`, m) => jump loop(m), case (\`done\`) => return () } in jump loop(\`3\`)`;
  assert.throws(() => checked(source), /pass it as a join parameter/u);
});

test("finding 12: __proto__ is an ordinary effect tag", async () => {
  const source = `fn main(io: ${effectType}): return String := let _ = drop io in handle h = bundle { \`__proto__\`: fn(v: String): return String := return v } in handle h2 = h and bundle { \`b\`: fn(v: String): return String := return v } in h2\`__proto__\`(\`x\`)`;
  assert.equal(await run(source), "x");
});

test("finding 13: dup after drop is rejected in evaluation order", () => {
  assert.throws(() => checked(`fn main(io: ${effectType}): return () := let _ = drop io in let x = () in let _ = drop x in let _ = dup x in return x`), /after it was consumed/u);
});

test("round 2 item 1: an unannotated thunk join gets its body result type", () => {
  const source = `fn main(io: ${effectType}): return \`b\` := let _ = drop io in force { thunk { join j(y: \`a\`) := return y in jump j(\`a\`) } : thunk return \`b\` }`;
  assert.throws(() => checked(source), /expected thunk return `b`, found thunk return `a`/u);
});

test("round 2 item 8: digit-leading top-level names use string export names", async () => {
  const source = `fn 1f(io: ${effectType}): return () := let _ = drop io in return ()
fn main(io: ${effectType}): return () := 1f(io)`;
  assert.deepEqual(await run(source), []);
});

test("round 2 items 13 and N4: closure bodies preserve consumption order and consume captures", async () => {
  const badOrder = `fn main(io: ${effectType}): return () := let _ = drop io in force thunk { let x = () in let _ = drop x in let _ = dup x in return x }`;
  assert.throws(() => checked(badOrder), /duplicated after it was consumed/u);
  const source = `fn main(io: ${effectType}): return Int := let _ = drop io in join loop(acc: thunk return Int, n: Int, flag: \`go\` | \`stop\`) := flag match { case \`go\` => let _ = drop acc in jump loop(thunk { return n }, \`5\`, \`stop\`), case \`stop\` => let _ = drop n in force acc } in jump loop(thunk { return \`0\` }, \`1\`, \`go\`)`;
  assert.equal(await run(source), "1");
});

test("round 2 item N1: join parameters do not shadow names in the in-part", async () => {
  const bundle = "thunk bundle { `print`: (String) -> return (), `next`: (Int) -> return Step }";
  const regular = `type Step = (\`again\`, Int) | (\`done\`)
fn main(io: ${bundle}): return () := join loop(io: ${bundle}, n: Int) := let _ = dup io in let step = io\`next\`(n) in step match { case (\`again\`, m) => jump loop(io, m), case (\`done\`) => let _ = drop io in return () } in jump loop(io, \`3\`)`;
  assert.deepEqual(await run(regular), []);
  const tail = `fn main(io: ${effectType}): return \`a\` := let _ = drop io in let x = \`a\` in handle h = bundle {} in let _ = drop h in join j(x: \`a\`) := return x in jump j(x)`;
  assert.equal(await run(tail), "a");
});

test("round 2 item N2: loop closures capture the current iteration snapshot", async () => {
  const source = `fn main(io: ${effectType}): return Int := let _ = drop io in join loop(acc: thunk return Int, n: Int, flag: \`go\` | \`stop\`) := flag match { case \`go\` => let _ = drop acc in jump loop(thunk { return n }, \`5\`, \`stop\`), case \`stop\` => let t = thunk { return n } in let _ = drop t in force acc } in jump loop(thunk { return \`0\` }, \`1\`, \`go\`)`;
  assert.equal(await run(source), "1");
});

test("round 2 item N3: abort cannot escape through a thunk or local function", () => {
  const thunk = `fn main(io: ${effectType}): return () := let _ = drop io in let g = handle h = bundle {} in let _ = drop h in { return thunk { abort () } : return () | thunk return () } in g match { case () => return (), case k => force k }`;
  const fn = `fn main(io: ${effectType}): return () := let _ = drop io in handle h = bundle {} in let _ = drop h in let f = fn(): return () := abort () in f()`;
  assert.throws(() => checked(thunk), /abort must be lexically enclosed by handle/u);
  assert.throws(() => checked(fn), /abort must be lexically enclosed by handle/u);
});

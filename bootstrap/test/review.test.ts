import assert from "node:assert/strict";
import { test } from "node:test";
import { check } from "../src/check.ts";
import { emit } from "../src/emit.ts";
import { parse } from "../src/parse.ts";
import { io } from "../runtime/io.ts";

const checked = (source: string): void => check(parse(source));

const run = async (source: string, effects: object = io): Promise<unknown> => {
  const program = parse(source);
  check(program);
  const module = await import(`data:text/javascript,${encodeURIComponent(emit(program))}`) as { main: (capabilities: object) => unknown };
  return module.main(effects);
};

test("a join body result cannot be hidden by a jump", () => {
  assert.throws(() => checked("fn main (): return `b` := join j(y: `a`) := return y in jump j(`a`)"), /type mismatch/u);
});

test("alias substitution avoids capture and forall comparison is alpha-equivalent", async () => {
  const source = `type K[A] = forall B. (B) -> return A
fn use[A](k: thunk K[A]): return A := { force k }[\`b\`](\`b\`)
fn main (): return Int := use[Int](thunk fn[X](x: X): return Int := let _ = drop x in return \`5\`)`;
  assert.equal(await run(source), "5");
});

test("jumps are tail-only and cannot be captured by closures", () => {
  assert.throws(() => checked("fn main (): return `x` := join j(v: `x`) := return v in let r = jump j(`x`) in return r"), /tail position/u);
  assert.throws(() => checked("fn main (): return `x` := join j(v: `x`) := return v in let f = fn(): return `x` := jump j(`x`) in f()"), /unknown join point/u);
});

test("a shadowing let initializer reads the outer binding", async () => {
  assert.equal(await run("fn id(x: `a`): return `a` := return x\nfn main (): return `a` := let x = `a` in let x = id(x) in return x"), "a");
});

test("loop pattern bindings do not collide with loop parameters", async () => {
  const effects = () => ({ next: (_capabilities: typeof effects, value: string): [string, string] | [string] => value === "0" ? ["done"] : ["again", String(Number(value) - 1)] });
  const source = `type Step = (\`again\`, Int) | (\`done\`)
fn main { \`next\`: (Int) -> return Step } (): return () := join loop(n: Int) := let step = perform \`next\`(n) in step match { case (\`again\`, n) => jump loop(n), case (\`done\`) => return () } in jump loop(\`3\`)`;
  assert.deepEqual(await run(source, effects), []);
});

test("an inner with wins when handlers provide the same tag", async () => {
  const source = "fn main (): return String := with handler[String] { `pick`: fn(): return String := return `outer` } in with handler[String] { `pick`: fn(): return String := return `inner` } in perform `pick`()";
  assert.equal(await run(source), "inner");
});

test("plain bundles are ordinary values", async () => {
  const source = "fn main (): return String := let b = bundle { `get`: fn(): return String := return `ok` } in b`get`()";
  assert.equal(await run(source), "ok");
});

test("parentheses always form tuples and braces group a forced BundleApp target", async () => {
  const bad = "fn main (): return String := let e = thunk bundle { `get`: fn(): return String := return `ok` } in (" + "force e)`get`()";
  assert.throws(() => checked(bad), /bundle access requires a bundle computation/u);
  const good = "fn main (): return String := let e = thunk bundle { `get`: fn(): return String := return `ok` } in {force e}`get`()";
  assert.equal(await run(good), "ok");
});

test("reserved and generated-prefix user names are mangled", async () => {
  const source = "fn main (): return `b` := let class = () in let _ = drop class in let Array = (`a`, `b`) in Array match { case (a, b) => let _ = drop a in return b }";
  assert.equal(await run(source), "b");
});

test("effects required by perform and calls must be available", () => {
  assert.throws(() => checked("fn main (): return () := perform `print`(`x`)"), /effect 'print' is not available/u);
  const source = "fn print { `print`: (String) -> return () } (): return () := perform `print`(`x`)\nfn main (): return () := print()";
  assert.throws(() => checked(source), /effect 'print' required by call is not available/u);
});

test("forcing a thunk requires its effects at the force site", () => {
  const source = "fn use(t: thunk { `fail`: (String) -> return String } return String): return String := force t\nfn main { `fail`: (String) -> return String } (): return String := use(thunk perform `fail`(`no`))";
  assert.throws(() => checked(source), /effect 'fail' required by call is not available/u);
});

test("an explicit empty thunk effect set rejects effectful bodies", () => {
  const source = "fn main { `fail`: (String) -> return String } (): return () := let _ = { thunk { perform `fail`(`no`) } : thunk {} return String } in return ()";
  assert.throws(() => checked(source), /effect 'fail' is not available/u);
});

test("tail jumps under with expressions stay stack-safe", async () => {
  const source = "fn main (): return `done` := join loop(flag: `go` | `stop`) := flag match { case `go` => with handler[`done`] {} in jump loop(`stop`), case `stop` => return `done` } in jump loop(`go`)";
  assert.equal(await run(source), "done");
});

test("recursive joins reject linear free-variable captures", () => {
  const source = "fn main (): return () := let x = () in join loop(n: Int) := let _ = drop n in let _ = drop x in return () in jump loop(`1`)";
  assert.throws(() => checked(source), /pass it as a join parameter/u);
});

test("__proto__ is an ordinary effect tag", async () => {
  const source = "fn main (): return String := with handler[String] { `__proto__`: fn(v: String): return String := return v } in perform `__proto__`(`x`)";
  assert.equal(await run(source), "x");
});

test("dup after drop is rejected in evaluation order", () => {
  assert.throws(() => checked("fn main (): return () := let x = () in let _ = drop x in let _ = dup x in return x"), /after it was consumed/u);
});

test("an unannotated thunk join gets its body result type", () => {
  const source = "fn main (): return `b` := force { thunk { join j(y: `a`) := return y in jump j(`a`) } : thunk return `b` }";
  assert.throws(() => checked(source), /expected thunk return `b`, found thunk return `a`/u);
});

test("digit-leading top-level names use string export names", async () => {
  assert.deepEqual(await run("fn 1f (): return () := return ()\nfn main (): return () := 1f()"), []);
});

test("closure bodies preserve consumption order", () => {
  const source = "fn main (): return () := force thunk { let x = () in let _ = drop x in let _ = dup x in return x }";
  assert.throws(() => checked(source), /duplicated after it was consumed/u);
});

test("join parameters do not shadow names in the in-part", async () => {
  const source = "fn main (): return Int := let n = `3` in join loop(n: Int) := return n in jump loop(n)";
  assert.equal(await run(source), "3");
});

test("a thunk created outside with uses the handler at force time", async () => {
  const outer = () => ({ pick: (_capabilities: typeof outer): string => "outer" });
  const source = "fn main { `pick`: () -> return String } (): return String := let t = thunk { perform `pick`() } in with handler[String] { `pick`: fn(): return String := return `inner` } in force t";
  assert.equal(await run(source, outer), "inner");
});

test("abort cannot escape through a thunk or local function", () => {
  const thunk = "fn main (): return () := with handler[()] { `a`: fn(): return () := force thunk { abort () } } in perform `a`()";
  const fn = "fn main (): return () := with handler[()] { `a`: fn(): return () := let f = fn(): return () := abort () in f() } in perform `a`()";
  assert.throws(() => checked(thunk), /abort is only allowed directly in a handler clause/u);
  assert.throws(() => checked(fn), /abort is only allowed directly in a handler clause/u);
});

test("abort outside a handler clause is rejected", () => {
  assert.throws(() => checked("fn main (): return () := abort ()"), /abort is only allowed directly in a handler clause/u);
});

test("with requires its body to return the handler result type", () => {
  assert.throws(() => checked("fn main (): return String := with handler[String] {} in return ()"), /expected return String, found return \(\)/u);
});

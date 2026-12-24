import { executeFile, reported } from "./reported.ts";
import { suite, test } from "node:test";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import path from "node:path";
import { readCore } from "#src/core-files.ts";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const root = path.resolve(import.meta.dirname, "..");
// Its own folder, so the golden outputs, which cover test/fixtures itself, do not take these in.
const fixture = (name: string): string => path.resolve(root, "test", "fixtures", "branches", `${name}.lumo`);
const compile = (source: string): unknown => toLtir(source, "lumo", { core, moduleName: "branches" });

// The C tests compile through zig, as test/c.test.ts's do; without it they are skipped with the reason.
const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

const printed = async (target: "ts" | "c", name: string): Promise<string> => {
  const ran = await reported(target, fixture(name), target === "c" ? { LUMO_CHECK: "1" } : {});
  return ran.stdout;
};

// What the program writes while it runs, then main's result, both as the matches the forms stand for give them.
const written = [
  "then", "else",
  "ran", "after",
  "condition",
  "a1", "a2", "b2", "a3", "a4", "b4", "a5", "b5", "a6", "b6",
  "small?", "small?", "odd?", "small?", "odd?",
];
const result = [
  "AB",
  "big two one none",
  "x",
  "fftttf",
  "ttftttftft",
  "small big none huge",
  "kept 6 bumped 6",
  "12 10,11 11,11",
  "1000000tf",
  "ytfttt",
];
const expected = [...written, ...result].map((line) => `${line}\n`).join("");

// What compiling the program says.
const reason = (source: string): string => {
  try {
    compile(source);
  } catch (error) {
    if (error instanceof Error) { return error.message; }
    throw error;
  }
  throw new Error(`compiled: ${source}`);
};
// A type error names the form the program wrote, not the match it stands for.
const rejected = (source: string, message: Readonly<RegExp>): void => {
  const found = reason(source);
  assert.match(found, message);
  assert.doesNotMatch(found, /\bmatch\b/u);
};

await suite("if, &&, || and !", async () => {
  await test("Lumo: branches and short circuits run as their matches on TS", async () => {
    assert.equal(await printed("ts", "forms"), expected);
  });

  await test("Lumo: branches and short circuits run as their matches on C", { skip: unlessZig("C branch test") }, async () => {
    assert.equal(await printed("c", "forms"), expected);
  });

  await test("Lumo: a module's own Bool does not change the forms' Bool on TS", async () => {
    assert.equal(await printed("ts", "shadowed"), "tf\n");
  });

  await test("Lumo: a module's own Bool does not change the forms' Bool on C", { skip: unlessZig("C shadowed Bool test") }, async () => {
    assert.equal(await printed("c", "shadowed"), "tf\n");
  });

  await test("Lumo: a ! branch fits either side of an if", () => {
    compile("cap Die { fn die(): !; }\nfn f{Die}(c: Bool) = if c { Die.die() }\nfn g{Die}(c: Bool): i32 = if c { 1 } else { Die.die() }\nfn h{Die}(c: Bool): i32 = if c { Die.die() } else { 2 }\nfn i{Die}(c: Bool): Bool = c && Die.die()");
  });

  await test("Lumo: a ! condition or operand fits where a Bool stands", () => {
    emit(toLtir("cap Die { fn die(): !; }\nfn f{Die}(): i32 = if Die.die() { 1 } else { 2 }\nfn g{Die}(): Bool = Die.die() && Bool.true\nfn h{Die}(): Bool = Die.die() || Bool.true\nfn i{Die}(): Bool = !Die.die()\nfn j{Die}() = if Die.die() { }", "lumo", { core, moduleName: "branches" }), { root: "branches" });
  });
});

await suite("if, &&, || and ! rejected", async () => {
  await test("Lumo: an if without else takes a () block", () => {
    rejected("fn f(c: Bool) = if c { 1 }", /^1:24: /u);
  });

  await test("Lumo: the branches of an if have one type", () => {
    rejected('fn f(c: Bool): i32 = if c { 1 } else { "a" }', /^1:40: .*String/u);
    rejected('fn f(c: Bool) = { let x = if c { 1u8 } else { 2u16 }; }', /^1:47: .*u16/u);
  });

  await test("Lumo: a condition and an operand are Bool", () => {
    rejected("fn f() = if 1 { }", /^1:13: /u);
    rejected("fn f(): Bool = 1 && Bool.true", /^1:16: /u);
    rejected("fn f(): Bool = Bool.true || 1", /^1:29: /u);
    rejected("fn f(): Bool = !1", /^1:17: /u);
    rejected('fn f(s: String): Bool = Bool.false && s', /^1:39: .*String/u);
  });

  await test("Lumo: an if takes braces", () => {
    rejected("fn f(c: Bool): i32 = if c 1 else 2", /^1:27: expected .*'\{'/u);
    rejected("fn f(c: Bool): i32 = if c { 1 } else 2", /^1:38: expected /u);
  });

  await test("Lumo: a struct in a condition is parenthesized", () => {
    // The `{` after p == P opens the block, where `x:` is no statement. A syntax error lists the tokens a place takes, so
    // It may name match.
    assert.match(reason("struct P { x: i32 }\nfn f(p: P): i32 = if p == P { x: 1 } { 1 } else { 2 }"), /^2:32: expected .*found ':'/u);
  });

  await test("Lumo: a let parameter is assigned on every path of an if", () => {
    rejected("fn f(let out: i32, c: Bool) = if c { out = 1 }", /out/u);
    rejected("fn f(let out: i32, c: Bool): Bool = c && { out = 1; Bool.true }", /out/u);
  });

  await test("Lumo: else is a keyword", () => {
    rejected("fn f(else: i32): i32 = 1", /^1:6: /u);
  });
});

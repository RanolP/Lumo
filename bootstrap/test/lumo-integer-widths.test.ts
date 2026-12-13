import { suite, test } from "node:test";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { execFile } from "node:child_process";
import { importEmitted } from "#src/target/emitted-module.ts";
import path from "node:path";
import { promisify } from "node:util";
import { readCore } from "#src/core-files.ts";
import { reported } from "./reported.ts";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");
const fixture = (name: string): string => path.resolve(root, "test", "fixtures", `${name}.lumo`);

const runMain = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { core, moduleName: "widths" }), { root: "widths" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  if (module === undefined) {throw new Error("the emitted program does not export main");}
  return module.main(() => ({}));
};

// The C tests compile through zig, as test/c.test.ts's do; without it they are skipped with the reason.
const executeFile = promisify(execFile);
const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

await suite("integer widths on TS", async () => {
  // Regression: an i7 operator needs a compiler-generated Sub impl, and From widens i7 into i32.
  await test("i7 subtraction computes 63 - 1", async () => {
    const expected = 62;
    assert.equal(await runMain("fn sub(a: i7, b: i7): i7 = a - b\nfn main(): i32 = From.from(sub(63i7, 1i7))\n"), expected);
  });

  // Regression: i7 arithmetic must trap at i7's own bound, not at its container's.
  await test("i7 addition past 63 traps", async () => {
    await assert.rejects(runMain("fn add(a: i7, b: i7): i7 = a + b\nfn main(): i32 = From.from(add(63i7, 1i7))\n"), /integer overflow/u);
  });

  // Regression: u24 multiplication must reach 2^24 - 1 without trapping.
  await test("u24 multiplication reaches its maximum", async () => {
    const maximum = 16_777_215;
    assert.equal(await runMain("fn mul(a: u24, b: u24): u24 = a * b\nfn main(): u32 = From.from(mul(4095u24, 4097u24))\n"), maximum);
  });

  // Regression: a literal outside i7's range is a type error, not a wrapped value.
  await test("an i7 literal of 64 is rejected", () => {
    assert.throws(() => toLtir("fn main(): i32 = From.from(64i7)\n", "lumo", { core }), /type mismatch: expected i7/u);
  });

  // Regression: TryFrom i32 -> i7 must accept in-range values and raise for out-of-range ones.
  await test("TryFrom narrows i32 into i7", async () => {
    const source = "fn fits(value: i32): i32 = match { with Raise[TryFromIntError] = Result.capture(); let n: i7 = TryFrom.try_from(value); n } {\n  Result.ok(n) => From.from(n),\n  Result.err(_) => 99,\n}\nfn main(): i32 = fits(100) + fits(0 - 64) + fits(5)\n";
    const expected = 40;
    assert.equal(await runMain(source), expected);
  });

  // Regression: a type named only as a call head, as i64 in i64.from, must still get its impls.
  await test("i64.from links with no other mention of i64", async () => {
    assert.equal(await runMain("fn main(): String = i64.from(5i32).to_string()\n"), "5");
  });

  // Regression: to_string must exist for a generated width.
  await test("i7 prints through to_string", async () => {
    assert.equal(await runMain("fn main(): String = (0i7 - 5i7).to_string()\n"), "-5");
  });
});

await suite("integer widths on C", async () => {
  // Regression: narrow types must share their container's C type yet keep their own range and conversions.
  await test("i7 and u24 compute the same results as TS", { skip: unlessZig("C integer widths test") }, async () => {
    const typescript = await reported("ts", fixture("odd-width-integers"), {});
    const compiled = await reported("c", fixture("odd-width-integers"), { LUMO_CHECK: "1" });
    assert.equal(typescript.stdout, "62\n16777215\n99\n-64\n");
    assert.equal(compiled.stdout, typescript.stdout);
  });

  // Regression: C's int8_t holds 64, so the i7 range check must trap explicitly.
  await test("i7 overflow traps", { skip: unlessZig("C i7 overflow test") }, async () => {
    await assert.rejects(reported("c", fixture("odd-width-overflow"), { LUMO_CHECK: "1" }), /lumo: integer overflow/u);
  });

  // Regression: negating i7's MIN does not overflow int8_t, so MIN % -1 needs its own check.
  await test("i7 MIN % -1 traps", { skip: unlessZig("C i7 remainder test") }, async () => {
    await assert.rejects(reported("c", fixture("narrow-minimum-remainder"), { LUMO_CHECK: "1" }), /lumo: integer overflow/u);
  });

  // Regression: parse's overflow test wrapped its unsigned limit when a digit exceeded the type's maximum.
  await test("u3 and i4 parse rejects out-of-range digits as TS does", { skip: unlessZig("C narrow parse test") }, async () => {
    const typescript = await reported("ts", fixture("narrow-parse"), {});
    const compiled = await reported("c", fixture("narrow-parse"), { LUMO_CHECK: "1" });
    assert.equal(compiled.stdout, typescript.stdout);
  });

  // Regression: the clause adapter left the call to a Raise clause unchecked, so JS returned the abort as a value.
  await test("u8.try_from(300) under Option.capture is none on TS and C", { skip: unlessZig("C try_from capture test") }, async () => {
    const typescript = await reported("ts", fixture("try-from-capture"), {});
    const compiled = await reported("c", fixture("try-from-capture"), { LUMO_CHECK: "1" });
    assert.equal(typescript.stdout, "7\n");
    assert.equal(compiled.stdout, typescript.stdout);
  });

  // Regression: a width above 64 has no C container and must be rejected by name.
  await test("u65 is rejected on C and runs on TS", { skip: unlessZig("C wide integer test") }, async () => {
    const typescript = await reported("ts", fixture("wide-integer"), {});
    assert.equal(typescript.stdout, "2\n");
    await assert.rejects(reported("c", fixture("wide-integer"), { LUMO_CHECK: "1" }), /C representation of u65 is undecided: widths above 64 are not supported/u);
  });
});

import { mkdtemp, writeFile } from "node:fs/promises";
import { suite, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { readCore } from "#src/core-files.ts";
import { toLtir } from "#src/compile.ts";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const core = await readCore();

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();

// Bits are those exact rational arithmetic gives. Values pass through a fn that is not inlined where the C compiler could
// Otherwise compute the result itself.
const program = String.raw`import core
import std.test

#[inline(never)] fn wide(x: f64): f64 = x
#[inline(never)] fn narrow(x: f32): f32 = x
fn order[T: PartialOrd](a: T, b: T): String = match PartialOrd.partial_cmp(a, b) {
  Option.some(Ordering.less) => "<",
  Option.some(Ordering.equal) => "=",
  Option.some(Ordering.greater) => ">",
  Option.none => "none",
}
fn whole(x: f64): String = match { with Raise[TryFromFloatError] = Option.capture(); i8.try_from(x) } { Option.some(n) => n.to_string(), Option.none => "none" }
fn exact(x: i64): String = match { with Raise[TryFromFloatError] = Option.capture(); f32.try_from(x) } { Option.some(n) => n.to_string(), Option.none => "none" }
fn same(x: f64): String = match { with Raise[TryFromFloatError] = Option.capture(); f32.try_from(x) } { Option.some(n) => n.to_string(), Option.none => "none" }
fn read(text: String): String = match { with Raise[ParseFloatError] = Result.capture(); f64.parse(text) } {
  Result.ok(x) => x.to_string(),
  Result.err(ParseFloatError.empty) => "empty",
  Result.err(ParseFloatError.invalid) => "invalid",
  Result.err(ParseFloatError.pos_overflow) => "too large",
  Result.err(ParseFloatError.neg_overflow) => "too small",
}
fn flip[T: Neg](x: T): T.Output = -x

#[test] fn literals_round_once{test.Test}() = {
  test.assert_eq(0.1f32.to_bits(), 1036831949);
  test.assert_eq(0.1f64.to_bits(), 4591870180066957722);
  let one: f32 = 1;
  test.assert_eq(one.to_bits(), 1065353216);
  // Halfway between two f32 values, and just above: through f64 the second would round as the first.
  test.assert_eq(1.000000059604644775390625f32.to_bits(), 1065353216);
  test.assert_eq(1.0000000596046447753906250000000001f32.to_bits(), 1065353217);
  test.assert_eq(1e-45f32.to_bits(), 1);
  test.assert_eq(5e-324f64.to_bits(), 1);
  test.assert_eq(1e-400f64.to_bits(), 0);
}
#[test] fn arithmetic_rounds_once{test.Test}() = {
  test.assert_eq((wide(0.1) + 0.2).to_string(), "0.30000000000000004");
  test.assert_eq((narrow(0.1) + 0.2).to_string(), "0.3");
  test.assert_eq((narrow(16777216) + 1).to_string(), "16777216.0");
  test.assert_eq((wide(1) / 3).to_string(), "0.3333333333333333");
  test.assert_eq((narrow(1) / 3).to_string(), "0.33333334");
  test.assert_eq((wide(-7) % 3).to_string(), "-1.0");
  test.assert_eq((wide(1e308) * 10).to_string(), "inf");
  test.assert_eq((wide(0) / 0).to_string(), "NaN");
  test.assert_eq((-wide(1) / 0).to_string(), "-inf");
  test.assert_eq(narrow(2).sqrt().to_string(), "1.4142135");
  test.assert_eq((wide(0.1) * 10 - 1).to_string(), "0.0");
  test.assert_eq(wide(0.1).mul_add(10, -1).to_string(), "5.551115123125783e-17");
  test.assert_eq(narrow(0.1).mul_add(10, -1).to_string(), "1.4901161e-8");
}
#[test] fn whole_numbers{test.Test}() = {
  test.assert_eq(wide(2.5).round_ties_even(), 2);
  test.assert_eq(wide(3.5).round_ties_even(), 4);
  test.assert_eq(wide(-2.5).floor(), -3);
  test.assert_eq(wide(-2.5).ceil(), -2);
  test.assert_eq(wide(-2.5).trunc(), -2);
  test.assert_eq(wide(-0.4).round_ties_even().to_string(), "-0.0");
}
#[test] fn comparison{test.Test}() = {
  test.assert(wide(-0.0) == 0, "the zeros are equal");
  test.assert(f64.nan() != f64.nan(), "NaN equals nothing");
  test.assert(!(f64.nan() < 1) && !(f64.nan() >= 1), "NaN has no order");
  test.assert_eq(order(f64.nan(), 1.0), "none");
  test.assert_eq(order(1.0, f64.infinity()), "<");
  with PartialOrd[f64] = f64.total_order();
  test.assert_eq(order(wide(-0.0), 0.0) + order(f64.nan(), f64.infinity()) + order(f64.nan(), f64.nan()), "<>=");
  test.assert(wide(-0.0) < 0, "a chosen order decides <");
}
#[test] fn negation{test.Test}() = {
  let zero: f64 = 0;
  test.assert_eq((-wide(0)).to_string(), "-0.0");
  test.assert_eq((zero - zero).to_string(), "0.0");
  test.assert_eq(3 - -wide(2), 5);
  test.assert_eq(-wide(2) * -3, 6);
  test.assert_eq(- -wide(1), 1);
  test.assert_eq(-wide(-2).abs(), -2);
  test.assert_eq(--5i32, 5);
  test.assert_eq(-(-0.5), 0.5);
  let least: i8 = -128;
  test.assert_eq(least.to_string(), "-128");
  test.assert_eq(flip(5i32), -5);
  test.assert_eq(flip(wide(1.5)), -1.5);
}
#[test] fn conversions{test.Test}() = {
  test.assert_eq(f64.from(narrow(0.1)).to_string(), "0.10000000149011612");
  test.assert_eq(f32.from_nearest(wide(0.1)).to_string(), "0.1");
  test.assert_eq(same(0.5), "0.5");
  test.assert_eq(same(0.1), "none");
  test.assert_eq(same(f64.nan()), "NaN");
  test.assert_eq(same(1e300), "none");
  test.assert_eq(whole(127), "127");
  test.assert_eq(whole(128), "none");
  test.assert_eq(whole(-128), "-128");
  test.assert_eq(whole(-129), "none");
  test.assert_eq(whole(0.5), "none");
  test.assert_eq(whole(f64.nan()), "none");
  test.assert_eq(exact(16777216), "16777216.0");
  test.assert_eq(exact(16777217), "none");
  test.assert_eq(f64.from_nearest(9223372036854775807i64).to_string(), "9.223372036854776e18");
  // Just above halfway between two f32 values; rounding to f64 first would make it the halfway point.
  test.assert_eq(f32.from_nearest(9007199791611905i64).to_bits(), 1509949441);
}
#[test] fn text{test.Test}() = {
  test.assert_eq(read("1e3"), "1000.0");
  test.assert_eq(read("+.5"), "0.5");
  test.assert_eq(read("-0"), "-0.0");
  test.assert_eq(read("inf"), "inf");
  test.assert_eq(read("-Infinity"), "-inf");
  test.assert_eq(read("nan"), "NaN");
  test.assert_eq(read(""), "empty");
  test.assert_eq(read("1_0"), "invalid");
  test.assert_eq(read(" 1"), "invalid");
  test.assert_eq(read("1e"), "invalid");
  test.assert_eq(read("1e400"), "too large");
  test.assert_eq(read("-1e400"), "too small");
  test.assert_eq(read("1e-400"), "0.0");
  // The number halfway between 1.0 and the next f64, exactly and with a digit after it.
  test.assert_eq(read("1.00000000000000011102230246251565404236316680908203125"), "1.0");
  test.assert_eq(read("1.000000000000000111022302462515654042363166809082031250000000000000000000000001"), "1.0000000000000002");
  test.assert_eq(wide(1e15).to_string(), "1000000000000000.0");
  test.assert_eq(wide(1e16).to_string(), "1e16");
  test.assert_eq(wide(1e-4).to_string(), "0.0001");
  test.assert_eq(wide(1e-5).to_string(), "1e-5");
}
#[test] fn neighbours{test.Test}() = {
  test.assert_eq(wide(1).next_up().to_string(), "1.0000000000000002");
  test.assert_eq(wide(1).next_down().to_string(), "0.9999999999999999");
  test.assert_eq(wide(0).next_up().to_bits(), 1);
  test.assert_eq(wide(0).next_down().to_string(), "-5e-324");
  test.assert(wide(1).max(f64.nan()).is_nan() && f64.nan().min(2).is_nan(), "NaN stays in max and min");
  test.assert_eq(wide(-0.0).max(0).to_string(), "0.0");
  test.assert_eq(wide(0).min(-0.0).to_string(), "-0.0");
  test.assert(f64.nan().is_nan() && !wide(1).is_nan(), "is_nan");
  test.assert(wide(1).is_finite() && !f64.nan().is_finite() && !f64.infinity().is_finite(), "is_finite");
  test.assert_eq(f32.nan().to_bits(), 2143289344);
  test.assert_eq(f32.from_bits(2143289345).to_bits(), 2143289344);
  test.assert_eq(f32.from_bits(4290772993).to_bits(), 2143289344);
}
impl flushing() = f32: Mul[f32, f32] {
  type Output = f32;
  fn mul(left: f32, right: f32): f32 = { let r = left.mul_add(right, 0); if r.abs() < 1.17549435e-38 { 0 } else { r } };
}
#[test] fn a_chosen_operation{test.Test}() = {
  test.assert_eq((narrow(1e-30) * 1e-10).to_string(), "1e-40");
  with Mul[f32, f32] = flushing();
  test.assert_eq((narrow(1e-30) * 1e-10).to_string(), "0.0");
}
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`f32 and f64 compute the same values on ${target}`, { skip: target === "c" && !zig ? "zig is unavailable through mise" : false }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-floats-${target}-`));
    const file = path.join(directory, "floats.lumo");
    await writeFile(file, program);
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "test", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
    assert.match(stdout, /^9 passed, 0 failed, 0 skipped$/mu, stdout);
    if (target === "c") {assert.match(stderr, /^lumo: 0 live objects\n$/u);}
  });
}));

const lowered = (source: string): string => JSON.stringify(toLtir(source, "lumo", { core }), (_key, value: unknown) => typeof value === "bigint" ? String(value) : value);
const accepted = (source: string): void => { assert.doesNotThrow(() => toLtir(source, "lumo", { core })); };
const rejected = (source: string, message: Readonly<RegExp>): void => { assert.throws(() => toLtir(source, "lumo", { core }), { message }); };

await suite("a number literal's type", async () => {
  await test("a real literal is f64 unless its place is another float type", () => {
    accepted("fn main(): f64 = { let x = 0.1; x }\nfn half(): f32 = 0.5\n");
    accepted("fn main(): f64 = { let x = 1; x + 0.5 }\n");
    rejected("fn main(): i32 = 0.5\n", /1:18: real literal requires a float type, got i32/u);
    rejected("fn main(): String = 0.5\n", /1:21: real literal requires a float type, got String/u);
    rejected("fn main(): i32 = 1.5i32\n", /1:21: a real literal cannot have an integer suffix/u);
    rejected("fn main(x: f32): f32 = x + 0.5f64\n", /type mismatch: expected f32, got f64/u);
  });

  await test("an integer literal in a float place must be one of its values, and a real one must fit", () => {
    accepted("fn main(): f32 = 16777216\n");
    rejected("fn main(): f32 = 16777217\n", /1:18: 16777217 is not a value of f32; write 16777217\.0 to round it/u);
    accepted("fn main(): f32 = 16777217.0\n");
    accepted("fn main(): f32 = 340282356779733661637539395458142568447.0\n");
    rejected("fn main(): f32 = 1e39\n", /1:18: 1e39 does not fit f32/u);
    rejected("fn main(): f64 = 1.8e308\n", /1:18: 1\.8e308 does not fit f64/u);
  });

  await test("a literal in a rigid type parameter's place is rejected", () => {
    rejected("fn one[T](x: T): T = 1\n", /integer literal requires a number type, got T/u);
    rejected("fn one[T](x: T): T = 1.0\n", /real literal requires a float type, got T/u);
  });

  await test("the f64 texts of a literal's value are its LTIR tag", () => {
    assert.ok(lowered("fn main(): f32 = 0.1\n").includes("0.10000000149011612"));
    assert.ok(lowered("fn main(): f64 = 100\n").includes("100.0"));
  });
});

await suite("conversions and patterns", async () => {
  await test("a conversion that would round names those that may", () => {
    rejected("fn main(x: f64): f32 = f32.from(x)\n", /no impl implements it; f32\.from_nearest rounds; f32\.try_from raises when f32 does not have the value/u);
    rejected("fn main(): f32 = f32.from(0.1)\n", /a literal of f32 is written with its suffix, 0\.1f32/u);
    rejected("fn main(x: i32): f32 = f32.from(x)\n", /f32\.from_nearest rounds; f32\.try_from raises when f32 does not have the value$/u);
    rejected("fn main(x: f64): i32 = i32.from(x)\n", /no impl implements it; i32\.try_from raises when i32 does not have the value$/u);
    accepted("fn main(x: i32): f64 = f64.from(x)\nfn short(x: i16): f32 = f32.from(x)\n");
  });

  await test("no pattern matches a float", () => {
    rejected("fn main(x: f64): i32 = match x { 1 => 1, _ => 0 }\n", /integer pattern requires an integer, got f64/u);
  });

  await test("an unsigned integer has no negation", () => {
    rejected("fn main(x: u8): u8 = -x\n", /Neg\[u8/u);
  });
});

await suite("contracts over floats", async () => {
  await test("equal values are proved equal and == proves nothing", () => {
    accepted("fn main(): f64\n  ensures return === 0.50\n= 0.5\n");
    accepted("fn main(): f64\n  ensures return === 1\n= 1.0\n");
    rejected("fn main(): f64\n  ensures return === 0.25\n= 0.5\n", /ensures/u);
  });
});

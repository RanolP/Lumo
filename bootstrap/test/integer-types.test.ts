import assert from "node:assert/strict";
import { run } from "./program.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const ranges: readonly (readonly [string, string, string])[] = [
  ["u8", "0", "255"],
  ["u16", "0", "65535"],
  ["u32", "0", "4294967295"],
  ["u64", "0", "18446744073709551615"],
  ["i8", "-128", "127"],
  ["i16", "-32768", "32767"],
  ["i32", "-2147483648", "2147483647"],
  ["i64", "-9223372036854775808", "9223372036854775807"],
  ["usize", "0", "18446744073709551615"],
  ["isize", "-9223372036854775808", "9223372036854775807"],
];

const zero = 0n;
const one = 1n;
const pendingTests: ReturnType<typeof test>[] = [];

for (const dialect of ["ltir", "lmir"] satisfies readonly ("ltir" | "lmir")[]) {
  for (const [name, lower, upper] of ranges) {
    pendingTests.push(test(`${dialect} ${name} accepts its endpoints and rejects values immediately outside its range`, () => {
      const minimum = BigInt(lower);
      const maximum = BigInt(upper);
      for (const value of [minimum, zero, maximum]) {
        toLtir(`fn n(): return ${name} := return \`${value}\``, dialect);
      }
      for (const value of [minimum - one, maximum + one]) {
        assert.throws(() => toLtir(`fn n(): return ${name} := return \`${value}\``, dialect), /type mismatch/u);
      }
    }));
  }

  pendingTests.push(test(`${dialect} integer types reject noninteger tags and type arguments`, () => {
    for (const value of ["hello", "1.0", "1e2", "0xff", " 1", "05", "-0"]) {
      assert.throws(() => toLtir(`fn n(): return i32 := return \`${value}\``, dialect), /type mismatch/u);
    }
    assert.throws(() => toLtir("fn n(): return u8[String] := return `3`", dialect), /does not take arguments/u);
  }), test(`${dialect} integer types pass through aliases and function calls`, () => {
    toLtir("type Byte = u8\nfn identity(x: Byte): return Byte := return x\nfn n(): return Byte := identity(`255`)", dialect);
  }), test(`${dialect} size integers are distinct from every fixed width, since the target picks their width`, () => {
    for (const source of ["fn widen(x: usize): return u64 := return x", "fn narrow(x: u32): return usize := return x", "fn signed(x: isize): return i64 := return x"]) {
      assert.throws(() => toLtir(source, dialect), /type mismatch/u);
    }
  }), test(`${dialect} built-in type names cannot be shadowed by type parameters, mu binders or aliases`, () => {
    for (const name of ["String", ...ranges.map(([integer]) => integer)]) {
      const parameterError = { message: `1:6: type parameter '${name}' shadows a built-in type` };
      assert.throws(() => toLtir(`fn f[${name}] (x: ${name}): return ${name} := return \`5\``, dialect), parameterError);
      assert.throws(() => toLtir(`type T = mu ${name}. ()`, dialect), new RegExp(`type parameter '${name}' shadows a built-in type`, "u"));
      assert.throws(() => toLtir(`type ${name} = String`, dialect), new RegExp(`type '${name}' shadows a built-in type`, "u"));
    }
  }));
}

await Promise.all(pendingTests);

await test("integer tags emit bigint for a wide integer and number for a narrow integer", async () => {
  const maximumU64 = 18_446_744_073_709_551_615n;
  const minimumI8 = -128;
  assert.equal(await run("fn main(): return u64 := return `18446744073709551615`"), maximumU64);
  assert.equal(await run("fn main(): return i8 := return `-128`"), minimumI8);
});

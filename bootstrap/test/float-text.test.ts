import { fromBits, readFloat, toBits, writeFloat } from "#runtime/float.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const one = 1n;
const bitsOf = (hexadecimal: string): bigint => BigInt(`0x${hexadecimal}`);
// 2^1024 - 2^970, the smallest integer past f64's largest value: it is as near to what would follow that value.
const quarterOf1024 = 256;
const tooLarge = bitsOf("fffffffffffffc".padEnd(quarterOf1024, "0"));

// Each text with the bits, in hexadecimal, that exact rational arithmetic rounds it to: points halfway between two values, exactly, then a
// Digit past them, which reading through f64 or stopping early gets wrong.
const texts: readonly (readonly [string, string, string])[] = [
  ["f32", "1.000000059604644775390625", "3f800000"],
  ["f32", "1.00000005960464477539062500000000000000000000000000001", "3f800001"],
  ["f32", "1.000000178813934326171875", "3f800002"],
  ["f32", "7.00649232162408535461864791644958065640130970938257885878534141944895541342930300743319094181060791015625e-46", "0"],
  ["f32", "7.0064923216240853546186479164495806564013097093825788587853414194489554134293030074331909418106079101562500001e-46", "1"],
  ["f32", "1.17549428e-38", "7fffff"],
  ["f32", "340282356779733661637539395458142568447.99999", "7f7fffff"],
  ["f64", "9007199254740993", "4340000000000000"],
  ["f64", "9007199254740993.00000000000000000000000000000001", "4340000000000001"],
  ["f64", "2.2250738585072011e-308", "fffffffffffff"],
  ["f64", "2.4703282292062327e-324", "0"],
  ["f64", "2.4703282292062328e-324", "1"],
  ["f64", String(tooLarge - one), "7fefffffffffffff"],
  ["f64", "0.0000000001e10", "3ff0000000000000"],
];

await test("a text reads as the value nearest to its number, the even one of two as near", () => {
  for (const [type, text, bits] of texts) {
    const [value, negative] = [readFloat(type, text), readFloat(type, `-${text}`)];
    assert.ok(typeof value === "number" && typeof negative === "number", text);
    assert.equal(toBits(type, value), bitsOf(bits), `${type} ${text}`);
    assert.ok(Object.is(negative, -value), `${type} -${text}`);
  }
  assert.equal(readFloat("f32", "340282356779733661637539395458142568448"), "pos_overflow");
  assert.equal(readFloat("f64", String(-tooLarge)), "neg_overflow");
  assert.equal(readFloat("f64", "1e99999999999999999999"), "pos_overflow");
  assert.equal(readFloat("f64", "1e-99999999999999999999"), 0);
});

const digits = (text: string): string => text.replace(/e.*/u, "").replace(".", "").replaceAll(/^0+|0+$/gu, "");

await test("a value's text is the shortest that reads back as it", () => {
  const written: readonly (readonly [string, string, string])[] = [
    ["f32", "3dcccccd", "0.1"],
    ["f32", "1", "1e-45"],
    ["f32", "7f7fffff", "3.4028235e38"],
    ["f32", "39800000", "0.00024414062"],
    ["f64", "3fb999999999999a", "0.1"],
    ["f64", "44b52d02c7e14af6", "1e23"],
    ["f64", "7fefffffffffffff", "1.7976931348623157e308"],
    ["f64", "10000000000000", "2.2250738585072014e-308"],
    ["f64", "8000000000000000", "-0.0"],
  ];
  for (const [type, bits, text] of written) {
    const value = fromBits(type, bitsOf(bits));
    assert.equal(writeFloat(type, value), text);
  }
});

await test("every text reads back as its value, from the smallest to the largest", () => {
  for (const [type, step, end] of [["f32", "f4243", "7f800000"], ["f64", "17f2f3a9c1b2d3", "7ff0000000000000"]]) {
    for (let bits = one; bits < bitsOf(end); bits += bitsOf(step)) {
      const value = fromBits(type, bits);
      assert.equal(readFloat(type, writeFloat(type, value)), value);
      // Both write the shortest text, so V8's f64 texts have the same digits.
      const [ours, engines] = [writeFloat(type, value), String(value)];
      if (type === "f64") {assert.equal(digits(ours), digits(engines));}
    }
  }
});

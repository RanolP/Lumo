import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const targets = await zigAvailable() ? ["ts", "c"] : ["ts"];

// Each line pairs what the program prints with the case it checks: the signed minimum's digits, widening that keeps the
// Sign or the magnitude, parse at both sides of each range's ends and on the sign rules, and try_from on both sides of the
// Target's range, including a u64 too large for i64 and a negative value for an unsigned type.
const cases = [
  ["let m: i64 = 0 - 9223372036854775807 - 1; m.to_string()", "-9223372036854775808"],
  ["let b: i8 = 0 - 127 - 1; let w: i64 = b.into(); w.to_string()", "-128"],
  ["let u: u32 = 4000000000; let w: i64 = From.from(u); w.to_string()", "4000000000"],
  ["let n: u64 = 18446744073709551615; n.to_string()", "18446744073709551615"],
  [String.raw`i8s(i8.parse("-128")) + " " + i8s(i8.parse("-129")) + " " + i8s(i8.parse("127")) + " " + i8s(i8.parse("128"))`, "-128 none 127 none"],
  [String.raw`u8s(u8.parse("+255")) + " " + u8s(u8.parse("-0")) + " " + u8s(u8.parse("")) + " " + u8s(u8.parse("+")) + " " + u8s(u8.parse("00"))`, "255 none none none 0"],
  [String.raw`i64s(i64.parse("9223372036854775807")) + " " + i64s(i64.parse("9223372036854775808")) + " " + i64s(i64.parse("-0")) + " " + i64s(i64.parse("1 "))`, "9223372036854775807 none 0 none"],
  ["i64.from(200u8).to_string() + \" \" + i32.from(0i16 - 300).to_string()", "200 -300"],
  ["r8(u8.try_from(300i32)) + \" \" + r8(u8.try_from(255usize)) + \" \" + r8(u8.try_from(0i64 - 1))", "err 255 err"],
  ["ri8(i8.try_from(128u8)) + \" \" + ri8(i8.try_from(0i64 - 128)) + \" \" + ri8(i8.try_from(0i64 - 129))", "err -128 err"],
  ["let n: u64 = 18446744073709551615; let t: Result[i64, TryFromIntError] = n.try_into(); r64(t) + \" \" + r64(i64.try_from(9223372036854775807u64))", "err 9223372036854775807"],
] as const;
const source = `cap Console { fn print(s: String) }
fn i8s(o: Option[i8]): String = match o { Option.some(v) => v.to_string(), Option.none => "none" }
fn u8s(o: Option[u8]): String = match o { Option.some(v) => v.to_string(), Option.none => "none" }
fn i64s(o: Option[i64]): String = match o { Option.some(v) => v.to_string(), Option.none => "none" }
fn r8(r: Result[u8, TryFromIntError]): String = match r { Result.ok(v) => v.to_string(), Result.err(e) => "err" }
fn ri8(r: Result[i8, TryFromIntError]): String = match r { Result.ok(v) => v.to_string(), Result.err(e) => "err" }
fn r64(r: Result[i64, TryFromIntError]): String = match r { Result.ok(v) => v.to_string(), Result.err(e) => "err" }
fn main{Console}() = {
${cases.map(([expression]) => `  Console.print({ ${expression} });`).join("\n")}
}
`;

await test(`From, Into, TryFrom, TryInto, to_string and parse agree at each integer range's ends on ${targets.join(" and ")}`, async () => {
  const directory = path.resolve(root, "out");
  await mkdir(directory, { recursive: true });
  const file = path.resolve(directory, "convert.lumo");
  await writeFile(file, source);
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
    assert.equal(stdout, cases.map(([, expected]) => `${expected}\n`).join(""), target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
});

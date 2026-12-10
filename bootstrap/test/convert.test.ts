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
// Sign or the magnitude, the ParseIntError kind parse raises at both sides of each range's ends and on the sign rules, and
// Try_from on both sides of the target's range, captured into Result and Option, including a u64 too large for i64 and a
// Negative value for an unsigned type.
const cases = [
  ["let m: i64 = 0 - 9223372036854775807 - 1; m.to_string()", "-9223372036854775808"],
  ["let b: i8 = 0 - 127 - 1; let w: i64 = b.into(); w.to_string()", "-128"],
  ["let u: u32 = 4000000000; let w: i64 = From.from(u); w.to_string()", "4000000000"],
  ["let n: u64 = 18446744073709551615; n.to_string()", "18446744073709551615"],
  [String.raw`i8s("-128") + " " + i8s("-129") + " " + i8s("127") + " " + i8s("128") + " " + i8s("256a")`, "-128 neg 127 pos pos"],
  [String.raw`u8s("+255") + " " + u8s("-0") + " " + u8s("") + " " + u8s("+") + " " + u8s("00") + " " + u8s("1 ")`, "255 invalid empty invalid 0 invalid"],
  [String.raw`i64s("9223372036854775807") + " " + i64s("9223372036854775808") + " " + i64s("-9223372036854775808") + " " + i64s("-9223372036854775809")`, "9223372036854775807 pos -9223372036854775808 neg"],
  ["i64.from(200u8).to_string() + \" \" + i32.from(0i16 - 300).to_string()", "200 -300"],
  ["r8(300i32) + \" \" + r8(255i32) + \" \" + r8(0i32 - 1)", "err 255 err"],
  ["let a: Option[i8] = { with Raise[TryFromIntError] = Option.capture(); i8.try_from(128u8) }; let b: Option[i8] = { with Raise[TryFromIntError] = Option.capture(); i8.try_from(0i64 - 128) }; o8(a) + \" \" + o8(b)", "none -128"],
  ["let n: u64 = 18446744073709551615; let t: Result[i64, TryFromIntError] = { with Raise[TryFromIntError] = Result.capture(); let v: i64 = n.try_into(); v }; match t { Result.ok(v) => v.to_string(), Result.err(e) => \"err\" }", "err"],
] as const;
const source = `import core
cap Console { fn print(s: String) }
fn kind(e: ParseIntError): String = match e { ParseIntError.empty => "empty", ParseIntError.invalid_digit => "invalid", ParseIntError.pos_overflow => "pos", ParseIntError.neg_overflow => "neg" }
fn i8s(s: String): String = match { with Raise[ParseIntError] = Result.capture(); i8.parse(s) } { Result.ok(v) => v.to_string(), Result.err(e) => kind(e) }
fn u8s(s: String): String = match { with Raise[ParseIntError] = Result.capture(); u8.parse(s) } { Result.ok(v) => v.to_string(), Result.err(e) => kind(e) }
fn i64s(s: String): String = match { with Raise[ParseIntError] = Result.capture(); i64.parse(s) } { Result.ok(v) => v.to_string(), Result.err(e) => kind(e) }
fn r8(n: i32): String = match { with Raise[TryFromIntError] = Result.capture(); u8.try_from(n) } { Result.ok(v) => v.to_string(), Result.err(e) => "err" }
fn o8(o: Option[i8]): String = match o { Option.some(v) => v.to_string(), Option.none => "none" }
fn main{Console}() = {
${cases.map(([expression]) => `  Console.print({ ${expression} });`).join("\n")}
}
`;

await test(`From, Into, TryFrom, TryInto, to_string, parse and capture agree at each integer range's ends on ${targets.join(" and ")}`, async () => {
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

import { mkdtemp, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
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
const zig = await zigAvailable();

const program = String.raw`import core
import std.os
import std.test

fn fill(v: Vec[u8], at: usize, mut b: Bytes) = if at < v.len() { b.push(v[at]); fill(v, at + 1, mut b) } else { () }
fn bytes(v: Vec[u8]): Bytes = { let b = Bytes.empty(); fill(v, 0, mut b); b }
fn given(v: Vec[u8]): os.OsString = os.OsString.from_bytes(bytes(v))
fn text(s: String): os.OsString = s.into()
fn string(o: os.OsString): Option[String] = { with Raise[Utf8Error] = Option.capture(); let s: String = TryFrom.try_from(o); s }

#[test] fn text_is_a_string{test.Test}() = {
  test.assert(string(text("한 a")) == Option.some("한 a"), "a String comes back");
  test.assert(given(Vec#{97, 98}) == text("ab"), "UTF-8 bytes are the String they spell");
  test.assert(string(given(Vec#{239, 187, 191, 97})) == Option.some("\u{FEFF}a"), "U+FEFF at the start stays");
  test.assert(text("").into_bytes() == Bytes.empty(), "empty");
}
#[test] fn other_bytes_stay{test.Test}() = {
  let bad = given(Vec#{97, 255, 98});
  test.assert(string(bad) == Option.none, "no String has these bytes");
  test.assert(bad.into_bytes() == bytes(Vec#{97, 255, 98}), "the bytes are as given");
  test.assert(bad != text("a\u{FFFD}b"), "U+FFFD is another name");
  test.assert(bad == given(Vec#{97, 255, 98}), "equal bytes");
  test.assert(bad != given(Vec#{97, 254, 98}), "other bytes");
}
#[test] fn escape_tells_names_apart{test.Test}() = {
  test.assert_eq(text("한 a.txt").escape(), "한 a.txt");
  test.assert_eq(given(Vec#{97, 255, 46, 116}).escape(), "$'a\\377.t'");
  test.assert_eq(text("a\nb").escape(), "$'a\\012b'");
  test.assert_eq(text("a\u{FFFD}").escape(), "a\u{FFFD}");
  // Text that looks quoted is quoted itself, and a quote or backslash inside is escaped.
  test.assert_eq(text("$'a\\377'").escape(), "$'$\\'a\\\\377\\''");
  // A surrogate and a cut sequence are no scalars.
  test.assert_eq(given(Vec#{237, 160, 128, 229, 149}).escape(), "$'\\355\\240\\200\\345\\225'");
}
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`an OsString keeps the bytes it was given on ${target}`, { skip: target === "c" && !zig ? "zig is unavailable through mise" : false }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-os-${target}-`));
    const file = path.join(directory, "os_string.lumo");
    await writeFile(file, program);
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "test", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
    assert.match(stdout, /^3 passed, 0 failed, 0 skipped$/mu);
    if (target === "c") {assert.match(stderr, /^lumo: 0 live objects\n$/u);}
  });
}));

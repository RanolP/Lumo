import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readCoreModules } from "#src/core-files.ts";
import { reported } from "./reported.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

// Bytes is core's struct over a Region; these programs use it from outside core, through its type impl.
const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const output = path.resolve(root, "out");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const skipC = await zigAvailable() ? false : "zig is unavailable through mise; skipping the C Bytes tests";

// What a run printed, and whether it failed.
interface Ran { readonly stdout: string; readonly stderr: string; readonly failed: boolean }
const outcome = (error: unknown): Ran => {
  if (!(error instanceof Error) || !("stderr" in error) || typeof error.stderr !== "string") { throw error; }
  return { stdout: "stdout" in error && typeof error.stdout === "string" ? error.stdout : "", stderr: error.stderr, failed: true };
};
// Runs a program as `run --target` does, C with LUMO_CHECK and LUMO_STATS, and reads what its main returns. Its main
// Returns what say gives, which core programs share: ok for true, bad for false. The C allocation counts include the
// Handler of the with test/reported.ts runs the program in.
const run = async (target: "ts" | "c", name: string, body: string): Promise<Ran> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `bytes-${name}.lumo`);
  await writeFile(file, `import core\nfn say(b: Bool): String = match b { Bool.true => "ok", Bool.false => "bad" }\n${body}`);
  try {
    const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined, LUMO_STATS: "1" });
    return { stdout, stderr, failed: false };
  } catch (error) {
    return outcome(error);
  }
};
// Runs on both targets, which must print the same; the C run's stderr is returned.
const both = async (name: string, body: string, printed: string): Promise<string> => {
  const [typescript, compiled] = [await run("ts", name, body), await run("c", name, body)];
  assert.equal(typescript.stdout, printed);
  assert.equal(compiled.stdout, printed);
  return compiled.stderr;
};

// The slices are [5, 4, 3] and, split off the front, [6, 5]; b keeps [4, 3, 2, 1]. Only with_capacity allocates.
const sharing = `fn fill(mut b: Bytes, n: u8) = match n == 0 { Bool.true => (), Bool.false => { b.push(n); fill(mut b, n - 1) } }
fn main(): (String, String, String, String) = {
  let b = Bytes.with_capacity(8);
  fill(mut b, 6);
  let s = b.slice(1, 4);
  let front = b.split_to(2);
  let r1 = say(core.and(s.len() == 3, core.and(s.get(0) == Option.some(5), s.get(2) == Option.some(3))));
  let r2 = say(core.and(front.len() == 2, core.and(front.get(0) == Option.some(6), front.get(1) == Option.some(5))));
  let r3 = say(core.and(b.len() == 4, core.and(b.get(0) == Option.some(4), b.get(4) == Option.none)));
  let c = Bytes.empty();
  c.append(b);
  c.push(9);
  let r4 = say(core.and(c.len() == 5, c.get(4) == Option.some(9)));
  (r1, r2, r3, r4)
}
`;
await test("Bytes pushes, appends, slices and splits on both targets, and slices share the Region", { skip: skipC }, async () => {
  // Two Regions: with_capacity's, and the one c's first append copies b into, which has room for the push.
  assert.equal(await both("sharing", sharing, "ok\nok\nok\nok\n"), "lumo: 0 live objects\nlumo: 3 allocations\n");
});

// Front ends before the Region's claimed end, so its push copies its bytes; b, which ends there, appends in place.
const copying = `fn main(): (String, String) = {
  let b = Bytes.with_capacity(8);
  b.push(1); b.push(2); b.push(3);
  let front = b.slice(0, 2);
  front.push(9);
  b.push(4);
  let r1 = say(core.and(front.len() == 3, core.and(front.get(1) == Option.some(2), front.get(2) == Option.some(9))));
  let r2 = say(core.and(b.get(2) == Option.some(3), b.get(3) == Option.some(4)));
  (r1, r2)
}
`;
await test("appending to a Bytes that does not end at its Region's claimed end copies it and leaves the other's bytes intact", { skip: skipC }, async () => {
  assert.equal(await both("copying", copying, "ok\nok\n"), "lumo: 0 live objects\nlumo: 3 allocations\n");
});

const ordered = `fn of(x: u8, y: u8): Bytes = { let b = Bytes.empty(); b.push(x); b.push(y); b }
fn main(): (String, String, String, String, String) = {
  let ab = of(1, 2);
  let r1 = say(core.and(ab == of(1, 2), ab != of(1, 3)));
  let r2 = say(core.and(ab < of(1, 3), of(2, 0) > ab));
  let r3 = say(core.and(ab.slice(0, 1) < ab, ab > ab.slice(0, 1)));
  let r4 = say(core.and(Bytes.empty() == Bytes.with_capacity(4), Bytes.empty() < ab.slice(1, 2)));
  let r5 = say(core.and(ab <= ab, ab.slice(1, 1) == Bytes.empty()));
  (r1, r2, r3, r4, r5)
}
`;
await test("Bytes compare byte by byte, and a proper prefix is less", { skip: skipC }, async () => {
  assert.match(await both("ordered", ordered, "ok\nok\nok\nok\nok\n"), /^lumo: 0 live objects\n/u);
});

// Pushing to the Bytes that ends at the claimed end moves it, when the Region is full, to one of twice the bytes it
// Needs: 2, 6, 14, ... 1022 bytes.
const pushed = (count: number): string => `fn fill(mut b: Bytes, n: usize) = match n == 0 { Bool.true => (), Bool.false => { b.push(7); fill(mut b, n - 1) } }
fn main(): String = { let b = Bytes.empty(); fill(mut b, ${count}); say(core.and(b.len() == ${count}, b.get(${count - 1}) == Option.some(7))) }
`;
await test("pushing 1000 bytes one by one allocates 9 Regions on the C target", { skip: skipC }, async () => {
  const full = 1000;
  const { stdout } = await run("ts", "pushed-ts", pushed(full));
  assert.equal(stdout, "ok\n");
  assert.deepEqual(await run("c", "pushed", pushed(full)), { stdout: "ok\n", stderr: "lumo: 0 live objects\nlumo: 10 allocations\n", failed: false });
});

await test("slice and split_to past the end trap on both targets", { skip: skipC }, async () => {
  const cases = [["slice-end", "b.slice(0, 2)"], ["slice-reversed", "b.slice(1, 0)"], ["split", "b.split_to(2)"]] as const;
  await Promise.all(cases.map(async ([name, call]) => {
    const body = `fn main(): String = { let b = Bytes.empty(); b.push(1); let s = ${call}; say(s.len() == 0) }\n`;
    const [typescript, compiled] = [await run("ts", name, body), await run("c", name, body)];
    assert.ok(typescript.failed && compiled.failed, name);
    assert.match(typescript.stderr, /lumo: trap/u);
    assert.match(compiled.stderr, /^lumo: trap$/mu);
  }));
});

// "a한😀" is 1 + 3 + 4 UTF-8 bytes. Cutting 한 after two of its bytes leaves 1 valid byte; C0 starts an overlong form,
// ED A0 a surrogate and F4 90 a scalar past U+10FFFF, so none of them is valid from its lead byte.
const utf8 = `fn of(v: Vec[u8]): Bytes = { let b = Bytes.empty(); fill(mut b, v, 0); b }
fn fill(mut b: Bytes, v: Vec[u8], at: usize) = match at == v.len() { Bool.true => (), Bool.false => { b.push(v[at]); fill(mut b, v, at + 1) } }
fn valid(b: Bytes): usize = match { with Raise[Utf8Error] = Result.capture(); String.from_utf8(b) } { Result.ok(s) => s.into_bytes().len(), Result.err(e) => 100 + e.valid_up_to }
fn main(): (String, String, String, String, String) = {
  let b = "a한😀".into_bytes();
  let r1 = say(core.and(b.len() == 8, b.get(1) == Option.some(237)));
  let r2 = say(core.and(valid(b) == 8, { with Raise[Utf8Error] = Option.capture(); String.from_utf8(b) } == Option.some("a한😀")));
  let r3 = say(core.and(valid(b.slice(0, 3)) == 101, valid(of(#{97, 192, 128})) == 101));
  let r4 = say(core.and(valid(of(#{237, 160, 128})) == 100, valid(of(#{244, 144, 128, 128})) == 100));
  let r5 = say(core.and(valid(of(#{237, 159, 191})) == 3, valid(of(#{244, 143, 191, 191, 98})) == 5));
  (r1, r2, r3, r4, r5)
}
`;
await test("into_bytes gives a String's UTF-8 bytes and from_utf8 raises where the valid UTF-8 ends", { skip: skipC }, async () => {
  assert.match(await both("utf8", utf8, "ok\nok\nok\nok\nok\n"), /^lumo: 0 live objects\n/u);
});

await test("outside core, a Bytes's fields are priv and Region is not a type", async () => {
  const core = await readCoreModules();
  const compile = (source: string) => (): unknown => toLtir(source, "lumo", { moduleName: "demo", core });
  assert.throws(compile("fn main(): usize = Bytes.empty().len\n"), /field len of Bytes is priv to module core/u);
  assert.throws(compile("fn main(): () = { let b = Bytes.empty(); let r = b.region; () }\n"), /field region of Bytes is priv to module core/u);
  assert.throws(compile("fn f(r: Region): i32 = 1\nfn main(): i32 = 1\n"), /unknown type Region/u);
});

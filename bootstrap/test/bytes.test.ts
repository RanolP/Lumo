import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { readCoreModules } from "#src/core-files.ts";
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
// Runs a program as `run --target` does, C with LUMO_CHECK and LUMO_STATS. Its main prints through say, which core
// Programs share: ok for true, bad for false.
const run = async (target: "ts" | "c", name: string, body: string): Promise<Ran> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `bytes-${name}.lumo`);
  await writeFile(file, `import core\ncap Console { fn print(s: String) }\nfn say{Console}(b: Bool) = match b { Bool.true => Console.print("ok"), Bool.false => Console.print("bad") }\n${body}`);
  try {
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "run", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined, LUMO_STATS: "1" } });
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
fn main{Console}() = {
  let b = Bytes.with_capacity(8);
  fill(mut b, 6);
  let s = b.slice(1, 4);
  let front = b.split_to(2);
  say(core.and(s.len() == 3, core.and(s.get(0) == Option.some(5), s.get(2) == Option.some(3))));
  say(core.and(front.len() == 2, core.and(front.get(0) == Option.some(6), front.get(1) == Option.some(5))));
  say(core.and(b.len() == 4, core.and(b.get(0) == Option.some(4), b.get(4) == Option.none)));
  let c = Bytes.empty();
  c.append(b);
  c.push(9);
  say(core.and(c.len() == 5, c.get(4) == Option.some(9)));
}
`;
await test("Bytes pushes, appends, slices and splits on both targets, and slices share the Region", { skip: skipC }, async () => {
  // Two Regions: with_capacity's, and the one c's first append copies b into, which has room for the push.
  assert.equal(await both("sharing", sharing, "ok\nok\nok\nok\n"), "lumo: 0 live objects\nlumo: 2 allocations\n");
});

// Front ends before the Region's claimed end, so its push copies its bytes; b, which ends there, appends in place.
const copying = `fn main{Console}() = {
  let b = Bytes.with_capacity(8);
  b.push(1); b.push(2); b.push(3);
  let front = b.slice(0, 2);
  front.push(9);
  b.push(4);
  say(core.and(front.len() == 3, core.and(front.get(1) == Option.some(2), front.get(2) == Option.some(9))));
  say(core.and(b.get(2) == Option.some(3), b.get(3) == Option.some(4)));
}
`;
await test("appending to a Bytes that does not end at its Region's claimed end copies it and leaves the other's bytes intact", { skip: skipC }, async () => {
  assert.equal(await both("copying", copying, "ok\nok\n"), "lumo: 0 live objects\nlumo: 2 allocations\n");
});

const ordered = `fn of(x: u8, y: u8): Bytes = { let b = Bytes.empty(); b.push(x); b.push(y); b }
fn main{Console}() = {
  let ab = of(1, 2);
  say(core.and(ab == of(1, 2), ab != of(1, 3)));
  say(core.and(ab < of(1, 3), of(2, 0) > ab));
  say(core.and(ab.slice(0, 1) < ab, ab > ab.slice(0, 1)));
  say(core.and(Bytes.empty() == Bytes.with_capacity(4), Bytes.empty() < ab.slice(1, 2)));
  say(core.and(ab <= ab, ab.slice(1, 1) == Bytes.empty()));
}
`;
await test("Bytes compare byte by byte, and a proper prefix is less", { skip: skipC }, async () => {
  assert.match(await both("ordered", ordered, "ok\nok\nok\nok\nok\n"), /^lumo: 0 live objects\n/u);
});

// Pushing to the Bytes that ends at the claimed end moves it, when the Region is full, to one of twice the bytes it
// Needs: 2, 6, 14, ... 1022 bytes. JavaScript runs out of stack before fill recurses 1000 deep, so it pushes 500.
const pushed = (count: number): string => `fn fill(mut b: Bytes, n: usize) = match n == 0 { Bool.true => (), Bool.false => { b.push(7); fill(mut b, n - 1) } }
fn main{Console}() = { let b = Bytes.empty(); fill(mut b, ${count}); say(core.and(b.len() == ${count}, b.get(${count - 1}) == Option.some(7))) }
`;
await test("pushing 1000 bytes one by one allocates 9 Regions on the C target", { skip: skipC }, async () => {
  const half = 500;
  const full = 1000;
  const { stdout } = await run("ts", "pushed-ts", pushed(half));
  assert.equal(stdout, "ok\n");
  assert.deepEqual(await run("c", "pushed", pushed(full)), { stdout: "ok\n", stderr: "lumo: 0 live objects\nlumo: 9 allocations\n", failed: false });
});

await test("slice and split_to past the end trap on both targets", { skip: skipC }, async () => {
  const cases = [["slice-end", "b.slice(0, 2)"], ["slice-reversed", "b.slice(1, 0)"], ["split", "b.split_to(2)"]] as const;
  await Promise.all(cases.map(async ([name, call]) => {
    const body = `fn main{Console}() = { let b = Bytes.empty(); b.push(1); let s = ${call}; say(s.len() == 0) }\n`;
    const [typescript, compiled] = [await run("ts", name, body), await run("c", name, body)];
    assert.ok(typescript.failed && compiled.failed, name);
    assert.match(typescript.stderr, /lumo: trap/u);
    assert.match(compiled.stderr, /\nlumo: trap\n/u);
  }));
});

await test("outside core, a Bytes's fields are priv and Region is not a type", async () => {
  const core = await readCoreModules();
  const compile = (source: string) => (): unknown => toLtir(source, "lumo", { moduleName: "demo", core });
  assert.throws(compile("fn main(): usize = Bytes.empty().len\n"), /field len of Bytes is priv to module core/u);
  assert.throws(compile("fn main(): () = { let b = Bytes.empty(); let r = b.region; () }\n"), /field region of Bytes is priv to module core/u);
  assert.throws(compile("fn f(r: Region): i32 = 1\nfn main(): i32 = 1\n"), /unknown type Region/u);
});

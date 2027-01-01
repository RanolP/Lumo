import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";

// A fn's requirements stay apart at a call whose type arguments make two of them one instance, as Enc[A] and Enc[B] at
// (i32, i32): each perform reaches the impl its own requirement was given.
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
const targets = await zigAvailable() ? ["ts", "c"] as const : ["ts"] as const;
const on = targets.join(" and ");

// Runs the program on each target, C with LUMO_CHECK, and expects main's result and that C leaks nothing.
const prints = async (name: string, source: string, expected: string): Promise<void> => {
  await mkdir(output, { recursive: true });
  const file = path.resolve(output, `requirement-${name}.lumo`);
  await writeFile(file, source);
  await Promise.all(targets.map(async (target) => {
    const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
    assert.equal(stdout, expected, target);
    if (target === "c") { assert.equal(stderr, "lumo: 0 live objects\n"); }
  }));
};

const enc = `cap Enc { fn enc(self: Self): i32; }
impl i32: Enc { fn enc(self: i32): i32 = self; }
impl negated() = i32: Enc { fn enc(self: i32): i32 = 0 - self; }
impl[A: Enc, B: Enc] (A, B): Enc { fn enc(self: (A, B)): i32 = { let (a, b) = self; a.enc() * 10 + b.enc() }; }
impl[T: Enc] Option[T]: Enc { fn enc(self: Option[T]): i32 = match self { Option.some(v) => v.enc(), Option.none => 0 }; }
fn two[A: Enc, B: Enc](a: A, b: B): i32 = (a, Option.some(b)).enc() + (b, a).enc() * 100
fn five[A: Enc](a: A): i32 = two(a, 5i32)
fn held[A: Enc, B: Enc](a: A, b: B): i32 = { let f: box fn (i32) -> i32 = fn (n: i32): i32 = a.enc() * n + b.enc(); f(3) }
`;

await test(`two bounds take one type for both on ${on}`, async () => {
  await prints("bounds", `${enc}fn main(): (String, String, String, String) = (
  two(1i32, 5i32).to_string(),
  two((1i32, 2i32), (3i32, 4i32)).to_string(),
  { with Enc[i32] = negated(); two(1i32, 2i32) }.to_string(),
  held(2i32, 1i32).to_string()
)
`, "5115\n35354\n-2112\n7\n");
});

await test(`a caller's impl and the fn's own of one instance stay apart, inlined too, on ${on}`, async () => {
  await prints("own", `${enc}fn main(): (String, String) = (five(1i32).to_string(), { with Enc[i32] = negated(); five(1i32) }.to_string())
`, "5115\n4895\n");
});

await test(`an impl for Vec[T] that builds a Vec[u8] itself meets Vec[u8] on ${on}`, async () => {
  await prints("layout", `cap Read { fn! read(n: usize): Self; }
impl u8: Read { fn! read(n: usize): u8 = 7u8; }
impl[T: Read] Vec[T]: Read { fn! read(n: usize): Vec[T] = {
  let mut raw: Vec[u8] = Vec.new();
  raw.push(1u8);
  let mut out: Vec[T] = Vec.new();
  if raw.len() == n { out.push(Read.read(n)) } else { () };
  out
}; }
fn read[T: Read](n: usize): T = Read.read(n)
fn main(): (String, String) = ({ let v: Vec[u8] = read(1); v.len() }.to_string(), { let v: Vec[Vec[u8]] = read(1); v[0][0] }.to_string())
`, "1\n7\n");
});

await test(`a fn and an operation that raise two types raise one for both on ${on}`, async () => {
  await prints("raise", `cap Pick[A, B] { fn! pick{Raise[A], Raise[B]}(self: Self, a: A, b: B): i32; }
impl i32: Pick[i32, i32] { fn! pick(self: i32, a: i32, b: i32): i32 = if self == 0 { Raise.raise(a) } else { Raise.raise(b) }; }
fn pick[A, B]{Raise[A], Raise[B]}(a: A, b: B, n: i32): i32 = if n == 0 { Raise.raise(a) } else { if n == 1 { Raise.raise(b) } else { n } }
fn named(n: i32): Result[i32, i32] = { with Raise[i32] = Result.capture(); pick(10i32, 20i32, n) }
fn performed(n: i32): Result[i32, i32] = { with Raise[i32] = Result.capture(); n.pick(10i32, 20i32) }
fn code(r: Result[i32, i32]): String = match r { Result.ok(v) => v.to_string(), Result.err(e) => (0 - e).to_string() }
fn main(): (String, String, String, String, String) = (code(named(0)), code(named(1)), code(named(2)), code(performed(0)), code(performed(1)))
`, "-10\n-20\n2\n-10\n-20\n");
});

await test(`a closure holds Layout[Option[A]] and Layout[Option[B]] by two names on ${on}`, async () => {
  await prints("captured", `fn both[A, B](a: A, b: B): usize = {
  let f: box fn (usize) -> usize = fn (n: usize): usize = {
    let mut x: Vec[Option[A]] = Vec.new();
    x.push(Option.some(a));
    let mut y: Vec[Option[B]] = Vec.new();
    y.push(Option.some(b));
    y.push(Option.none);
    x.len() * 10 + y.len() + n
  };
  f(100)
}
fn main(): (String, String) = (both(1u8, 2i64).to_string(), both(1i32, 2i32).to_string())
`, "112\n112\n");
});

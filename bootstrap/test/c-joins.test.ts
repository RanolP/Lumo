import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { reported } from "./reported.ts";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(root, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", repository, "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};

const run = async (target: "ts" | "c", file: string): Promise<{ stdout: string; stderr: string }> => {
  const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined });
  return { stdout, stderr };
};

// The C backend tests compile through zig; without it they are skipped with the reason.
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

// Guard: a jump's tail position is measured from the with that binds its join (ltir.typ, jump), so a join bound in a let's
// Value is jumped to from that with's body, also out of a nested with, which drops what that with installed. A Lumo match
// Whose or-pattern alternatives or failed guards reach one arm jumps to that arm's join (lumo/lowering/shared-arms.ts). A join
// That consumes a value bound around its with takes it as a parameter once lowered (lowering/join-captures.ts).
const fixtures: readonly (readonly [string, string])[] = [["join-not-in-tail.ltir", "joined\n"], ["jump-out-of-with-not-in-tail.ltir", "joined\n"], ["or-guard-joins.lumo", "8107906\n"], ["join-capture-consumed.lmir", "joined\n"], ["shared-arm-moves.lumo", "x?xy?yz\n"]];
await Promise.all(fixtures.map(async ([fixture, expected]) => { await test(`join fixture ${fixture} runs the same on both targets`, { skip: unlessZig("C backend join test") }, async () => {
    const file = path.resolve(root, "test", "fixtures", fixture);
    const [typescript, compiled] = [await run("ts", file), await run("c", file)];
    assert.equal(typescript.stdout, expected);
    assert.equal(compiled.stdout, typescript.stdout);
    assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
  });
}));

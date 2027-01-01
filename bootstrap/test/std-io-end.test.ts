import type { Program, Target } from "./both-targets.ts";
import { commandOf, onBoth, shell, written } from "./both-targets.ts";
import assert from "node:assert/strict";
import { compiledCommand } from "./lumo.ts";

// How a program ends: its exit code and what the runtime says, when its output arrives and when it does not.
type Ended = readonly [stdout: string, stderr: string, code: number | null];
const ended = async (program: Program, script: string): Promise<Ended> => {
  const { stdout, stderr, code } = await shell(program, script);
  return [stdout, stderr.replace("lumo: 0 live objects\n", "").replace(/(?<=output lost: ).*/u, "why"), code];
};
const lost = "lumo: output lost: why\n";
const trap = "lumo: trap\n";
const trapCode = 101;
const own = 5;

// Writes, then ends as its first argument says.
const ending = `import core.io
import std.cli
import std.fs
import std.os
import "std.io" as out

fn argument{cli.Args}(): os.OsString = match { with Raise[Missing] = Option.capture(); cli.Args.get(0) } { Option.some(a) => a, Option.none => From.from("") }
fn main{fs.Fs, cli.Args}(): i32 = {
  let mut output = out.stdout(); let act = argument();
  out.println("said");
  if act == From.from("told") { match output.flush() { Option.none => 0, Option.some(_) => 5 } } else {
    if act == From.from("five") { 5 } else {
      if act == From.from("wide") { 256 } else {
        if act == From.from("trap") { let none: Vec[i32] = Vec.new(); none[0] } else { 0 }
      }
    }
  }
}

`;
// A test that passes and one that traps.
const crashing = `import std.test

#[test]
fn passes{test.Test}() = test.assert_eq(1, 1)
#[test]
fn crashes{test.Test}() = { let none: Vec[i32] = Vec.new(); test.assert_eq(none[0], 1) }
`;
const programs = new Map<Target, Promise<Program>>();
const programOn = async (target: Target): Promise<Program> => {
  const made = programs.get(target) ?? commandOf(target, "ending", ending);
  programs.set(target, made);
  const program = await made;
  return program;
};
const actsInto = async (target: Target, redirected: string): Promise<readonly Ended[]> => {
  const program = await programOn(target);
  const all = await Promise.all(["none", "told", "five", "wide", "trap"].map(async (act) => { const one = await ended(program, `"$@" ${act} ${redirected}`); return one; }));
  return all;
};
await onBoth("the exit code is main's result or the trap's", async (target) => {
  assert.deepEqual(await actsInto(target, ""), [["said\n", "", 0], ["said\n", "", 0], ["said\n", "", own], ["said\n", "", 0], ["said\n", trap, trapCode]]);
});
await onBoth("a lost output puts 1 in place of 0 and leaves every other exit code", async (target) => {
  assert.deepEqual(await actsInto(target, "> /dev/full"), [["", lost, 1], ["", lost, own], ["", lost, own], ["", lost, 1], ["", `${trap}${lost}`, trapCode]]);
  // Nowhere to say why it ended changes nothing.
  assert.deepEqual(await ended(await programOn(target), '"$@" trap 2> /dev/full'), ["said\n", "", trapCode]);
});
await onBoth("a report is written as a program's output is", async (target) => {
  const { directory, file } = await written(`crashing_${target}`, crashing);
  const { command } = await compiledCommand(["test", "--target", target, file]);
  const report = { directory, command };
  assert.deepEqual(await ended(report, '"$@"'), ["test passes\n  ok\ntest crashes\n  crashed\n", trap, trapCode]);
  assert.deepEqual(await ended(report, '"$@" > /dev/full'), ["", `${trap}${lost}`, trapCode]);
});

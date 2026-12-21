import { allocated } from "./allocations.ts";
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

const run = async (target: "ts" | "c", file: string, statistics = false): Promise<{ stdout: string; stderr: string }> => {
  const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: target === "c" ? "1" : undefined, LUMO_STATS: statistics ? "1" : undefined });
  return { stdout, stderr };
};

// The C backend tests compile through zig; without it they are skipped with the reason.
const zig = await zigAvailable();
const unlessZig = (reason: string): string | false => zig ? false : `zig is unavailable through mise; skipping ${reason}`;

// A cell is built from the Alloc its term required: the entry's goes through the runtime, an arena's through its
// Allocate, and each records its Alloc's Owner. A copy reuses a cell only when that Owner is the new value's Alloc's:
// Copying the entry's list reuses its cell, so it allocates nothing more than passing the list on, and copying the
// Arena's takes one fresh cell more than dropping it for the static nil (lipir.typ 프레임 셀).
await test("cells come from the Alloc their term required and are reused only under the same Owner", { skip: unlessZig("C allocator test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "alloc-arena.ltir");
  const { stdout } = await run("ts", file);
  assert.equal(stdout, "arena\nentry\n");
  const copied = await allocated(file, "copied", { printed: stdout });
  assert.equal(copied - await allocated(file, "entry-passed", { printed: stdout, replacements: [["let reused = copy(outer) in", "let reused = return outer in"]] }), 0);
  const dropped = { printed: "empty\nentry\n", replacements: [["in copy(inner) in", "in let _ = drop inner in return { roll (`nil`) : List } in"]] } as const;
  assert.equal(copied - await allocated(file, "arena-dropped", dropped), 1);
});

// A Lumo program that builds and maps a recursive list requires Alloc without writing it.
await test("a Lumo program builds and maps a recursive list on both targets and releases every cell", { skip: unlessZig("C Lumo list test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "list-map.lumo");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "doubled sum is 12\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// Out_of_memory returns to the runtime when its clause aborts, and the runtime then releases what it was given.
await test("a with that aborts on AllocError ends its block on both targets and releases every cell", { skip: unlessZig("C AllocError abort test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "alloc-abort.lumo");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "out of memory\nreserved\nab\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

// A raise caught by a with leaves a name its body only copied to the code after it, which reads it once more.
await test("a raise caught by a with keeps a value its body only copied, on both targets, and releases every cell", { skip: unlessZig("C raise test") }, async () => {
  const file = path.resolve(root, "test", "fixtures", "raise-keeps-copied.lumo");
  const [typescript, compiled] = [await run("ts", file), await run("c", file)];
  assert.equal(typescript.stdout, "abc survived\nlit survived\n");
  assert.equal(compiled.stdout, typescript.stdout);
  assert.match(compiled.stderr, /^lumo: 0 live objects\n$/u);
});

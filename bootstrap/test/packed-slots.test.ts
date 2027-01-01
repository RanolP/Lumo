import { onBoth, skipC } from "./both-targets.ts";
import assert from "node:assert/strict";
import { emitC } from "#src/target/c.ts";
import path from "node:path";
import { readCore } from "#src/core-files.ts";
import { reported } from "./reported.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

// C packs the values of a type that has few into the bits that tell them apart (lumo.typ Vec).
const file = path.resolve(import.meta.dirname, "fixtures", "packed", "slots.lumo");

// What the program writes of a type, by its own rule: 21 values in turn, where a copy has two set to the first and the last
// Added, and another copy only the first added.
const length = 21;
const middle = 9;
const set: ReadonlySet<number> = new Set([middle, length - 1]);
const line = (...all: readonly string[]): string => {
  const old = Array.from({ length }, (_item, at) => all[at % all.length]);
  const changed = old.map((item, at) => set.has(at) ? all[0] : item);
  return `${[...changed, ...all.slice(-1)].join("")} ${old.join("")} ${old.join("")}${all[0]}\n`;
};
const digits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c", "d", "e", "f"];
const expected = [line("."), line("0", "1", "1"), line("-", "0", "1"), line("=", "-", "1", "0"), line("t", "l", "h"), line("1c", "0a", "1b", "0c", "1a"), line(...digits), line(...digits, "g")].join("");

await onBoth("a Vec of few values gives back each, and a copy keeps its own", async (target) => {
  const { stdout, stderr } = await reported(target, file, { LUMO_CHECK: "1" });
  assert.equal(stdout, `${expected}\n`);
  if (target === "c") { assert.match(stderr, /^lumo: 0 live objects\n$/u); }
});

const core = await readCore();
// How many slots share a byte in the C of a Vec of the type: none when a slot takes no bits, and one when it is not packed.
const inByte = (type: string, declarations = ""): string => {
  const code = emitC(toLtir(`${declarations}\nfn first(v: Vec[${type}]): i32 = { let item = v[0]; 1 }\nfn main(): i32 = first(Vec.new())\n`, "lumo", { moduleName: "demo", core }), { root: "demo" });
  return /\[at \/ (?<each>\d)\]/u.exec(code)?.groups?.each ?? "1";
};

await test("a slot takes 1, 2 or 4 bits for up to 2, 4 or 16 values, and C's own size for more", { skip: skipC }, () => {
  assert.deepEqual(["Bool", "Option[Bool]", "(Bool, Bool)", "Option[Option[(Bool, Bool)]]", "u8", "String"].map((type) => inByte(type)), ["8", "4", "4", "2", "1", "1"]);
  const many = "enum Nine { .a, .b, .c, .d, .e, .f, .g, .h, .i }";
  assert.deepEqual([inByte("Nine", many), inByte("(Nine, Bool)", many)], ["2", "1"]);
});

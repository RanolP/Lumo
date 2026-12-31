import { coreName, linkLmir } from "#src/link.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

const core = await readCore();
const linked = (source: string): string => print(linkLmir([{ name: "demo", source: `${source}fn main(): i32 = 1\n`, package: "demo" }, { name: coreName, source: core, package: coreName }], "demo"));
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};

// Get.get's performer hands Raise[Missing] to the fn, whatever with is around the place the fn is written.
await test("a fn of an impl written in a with takes its operation's effects from the performer, before any with around it", async () => {
  const get = `cap Get { fn get{Raise[Missing]}(at: usize): i32; }
fn at{Get}(i: usize): Option[i32] = { with Raise[Missing] = Option.capture(); Get.get(i) }
fn show(o: Option[i32]): i32 = match o { Option.some(n) => n, Option.none => 0 - 1 }
fn fails{Raise[Missing]}(): i32 = Raise.raise(Missing)
`;
  const plain = "fn main(): Bool = { let v: Vec[i32] = Vec#{7}; with Get { fn get(i: usize): i32 = v.get(i); }; show(at(0)) == 7 && show(at(1)) == 0 - 1 }\n";
  assert.equal(await run(`${get}${plain}`), true);
  const inside = `fn inside(i: usize): Option[i32] = {
  let v: Vec[i32] = Vec#{7};
  with Raise[Missing] = Option.capture();
  with Get { fn get(i: usize): i32 = if i == 5 { fails() } else { v.get(i) }; };
  show(at(i)) * 10
}
fn main(): Bool = show(inside(0)) == 70 && show(inside(1)) == 0 - 10 && show(inside(5)) == 0 - 10
`;
  assert.equal(await run(`${get}${inside}`), true);
  const received = "fn enclosing{Raise[Missing]}(i: usize): i32 = { with Get { fn get(i: usize): i32 = Raise.raise(Missing); }; show(at(i)) }\nfn main(): Bool = show({ with Raise[Missing] = Option.capture(); enclosing(1) }) == 0 - 1\n";
  assert.equal(await run(`${get}${received}`), true);
  // Only what the fn requires beyond its operation is the enclosing function's to give.
  assert.match(linked(`${get}fn needs(): i32 = { with Get { fn get(i: usize): i32 = fails(); }; show(at(1)) }\n`), /^fn _L4demo5needs`needs` \{IntSub\[i32, i32, i32\], Trap\} /mu);
});

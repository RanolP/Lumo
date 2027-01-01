import { readCore, readCoreModules } from "#src/core-files.ts";
import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { test } from "node:test";
import { toLtir } from "./linking.ts";

const core = await readCore();
const lower = (source: string): string => print(toLtir(source, "lumo", { moduleName: "demo", core }));
// Compiles a trivial program against core with extra declarations, to check what core itself may declare.
const misplaced = (extra: string) => (): unknown => toLtir("fn main(): i32 = 1\n", "lumo", { moduleName: "demo", core: `${core}${extra}` });
const run = async (source: string): Promise<unknown> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module?.main(() => ({}));
};

await test("Bool and Ordering come from core's prelude, and core's functions through import core", async () => {
  assert.equal(await run("import core\nfn main(): Bool = Bool.true && core.not(Bool.false)\n"), true);
  assert.equal(await run("import core\nfn main(): Ordering = core.reverse(Ordering.less)\n"), 1);
  const matched = "fn code(b: Bool): i32 = match b { Bool.false => 0, Bool.true => 1 }\nfn main(): i32 = code(Bool.true)\n";
  assert.equal(await run(matched), 1);
});

await test("a program keeps only the core declarations it reaches", () => {
  assert.doesNotMatch(lower("fn main(): i32 = 1\n"), /_L4core/u);
  const printed = lower("import core\nfn main(): Bool = core.not(Bool.true)\n");
  assert.match(printed, /^type _L4core4Bool`Bool` = `core#Bool\.false=false` \| `core#Bool\.true=true`$/mu);
  assert.match(printed, /^fn _L4core3not`not` /mu);
  assert.doesNotMatch(printed, /_L4core7reverse|_L4core8Ordering/u);
});

await test("a module's own declaration shadows a prelude type", async () => {
  // Its variant is an object of its own enum, where core's Bool is a boolean.
  assert.equal(JSON.stringify(await run("enum Bool { .no, .yes }\nfn main(): Bool = Bool.yes\n")), '{"yes":{}}');
});

await test("core declares Trap and IntAdd, which keep their names and stay out of signatures", () => {
  const printed = lower("fn main(): i32 = 1 + 2\n");
  assert.ok(printed.startsWith("cap Trap { `trap`: fn () -> return ! }\n\ncap IntAdd[_V0`Self`, _V1`R`, _V2`O`] { `trapping_add`: fn {Trap} (`left`: _V0, `right`: _V1) -> return _V2 }\n\n"));
  assert.throws(() => lower("import core\nfn f{core.Trap}() = ()\nfn main(): i32 = 1\n"), /cap Trap is implicit and is not written in effects/u);
  assert.throws(() => lower("import core\nfn main() = core.Trap.trap()\n"), /of an implicit cap is performed only in core/u);
});

await test("core's Alloc has its super Owner's free as its own, and concat requires it with AllocError, whose out_of_memory may abort and returns !", async () => {
  const printed = lower("import core\nfn main(): String = core.concat(\"a\", \"b\")\n");
  assert.doesNotMatch(printed, /Owner/u);
  assert.match(printed, /^cap Alloc \{ `allocate`: fn \(`size`: usize, `align`: usize\) -> return _L4core6Option\[Block\], `resize`: [^}]*, `remap`: fn \(`block`: Block, `align`: usize, `size`: usize\) -> return _L4core6Option\[Block\], `free`: fn \(`block`: Block, `align`: usize\) -> return \(\) \}$/mu);
  assert.match(printed, /^cap AllocError \{ `out_of_memory`: fn! \(`size`: usize\) -> return ! \}$/mu);
  assert.match(printed, /^cap Text\[_V0`Self`\] \{ `concat`: fn \{Alloc, AllocError\} \(`left`: _V0, `right`: _V0\) -> return _V0, `utf8_len`: fn \(`text`: _V0\) -> return usize, `encode`: fn \{Alloc, AllocError\} \(`text`: _V0\) -> return Region, `decode`: fn \{Alloc, AllocError\} \(`bytes`: Region, `start`: usize, `len`: usize\) -> return _V0 \}$/mu);
  assert.match(printed, /^fn! _L4demo4main`main` \{Text\[String\], Alloc, AllocError\} /mu);
  assert.equal(await run("import core\nfn main(): String = core.concat(\"a\", \"b\")\n"), "ab");
});

await test("core's Layout makes Regions, which only core names, and returns each mut parameter after its result", () => {
  const first = "fn first(): u8 = { let mut r = Layout.region(1, byte_layout()); let mut start: usize = 0; Layout.claim(mut r, mut start, 0, 1, byte_layout()); Layout.store(mut r, 0, 7u8); Layout.load(r, 0) }\n";
  const printed = print(toLtir("import core\nfn main(): u8 = core.first()\n", "lumo", { moduleName: "demo", core: `${core}${first}` }));
  assert.match(printed, /^cap Layout\[_V0`T`\] \{ .*`claim`: fn \{Alloc, AllocError\} \(`r`: Region, `start`: usize, `len`: usize, `extra`: usize, `of`: _L4core5Holds\[_V0\]\) -> return \(\(\), Region, usize\).*`store`: fn \(`r`: Region, `at`: usize, `value`: _V0\) -> return \(\(\), Region\)/mu);
  assert.match(printed, /^fn! _L4demo4main`main` \{Layout\[u8\], Alloc, AllocError\} /mu);
  assert.throws(() => lower("fn f(r: Region): i32 = 1\nfn main(): i32 = 1\n"), /unknown type Region/u);
});

await test("core performs Compare, which the runtime gives each integer type as Ordering", async () => {
  const comparing = `${core}fn cmp64(left: i64, right: i64): Ordering = Compare.compare(left, right)\nfn cmp8(left: u8, right: u8): Ordering = Compare.compare(left, right)\n`;
  const ordering = async (call: string): Promise<unknown> => {
    const code = emit(toLtir(`import core\nfn main(): Ordering = ${call}\n`, "lumo", { moduleName: "demo", core: comparing }), { root: "demo" });
    const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
    return module?.main(() => ({}));
  };
  assert.equal(await ordering("core.cmp64(3, 5)"), -1);
  assert.equal(await ordering("core.cmp64(5, 5)"), 0);
  assert.equal(await ordering("core.cmp64(9223372036854775807, 0)"), 1);
  assert.equal(await ordering("core.cmp8(255, 254)"), 1);
  // Outside core, Compare is not in scope, so `Compare.compare` reads as an associated function of a type.
  assert.throws(() => lower("fn main(): i32 = { Compare.compare(1, 2); 0 }\n"), /type-associated functions are not yet specified/u);
});

await test("core performs ! operations, and a call whose result is ! fits any slot", async () => {
  const stopping = `${core}fn unwrap_or_trap(o: Option[i32]): i32 = match o { Option.some(v) => v, Option.none => Trap.trap() }
fn stop(): ! = Trap.trap()
fn first(o: Option[String]): String = match o { Option.none => stop(), Option.some(s) => s }\n`;
  const main = async (body: string): Promise<unknown> => {
    const code = emit(toLtir(`import core\nfn main(): ${body}\n`, "lumo", { moduleName: "demo", core: stopping }), { root: "demo" });
    const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
    return module?.main(() => ({}));
  };
  const seven = 7;
  assert.equal(await main("i32 = core.unwrap_or_trap(Option.some(7))"), seven);
  assert.equal(await main("String = core.first(Option.some(\"a\"))"), "a");
  await assert.rejects(main("i32 = core.unwrap_or_trap(Option.none)"), /lumo: trap$/u);
  assert.throws(misplaced("fn stop(x: !): i32 = 1\n"), /! is written only as a result type/u);
  assert.throws(misplaced("fn stop(x: i32): ! = x\n"), /type mismatch: expected !, got i32/u);
});

await test("the prelude holds core's caps, so a bound names PartialEq without an import", () => {
  const printed = lower("fn same[T: PartialEq](a: T, b: T): Bool = PartialEq.eq(a, b)\nfn main{PartialEq[i32]}(): Bool = same(1, 2)\n");
  assert.match(printed, /^cap _L4core9PartialEq`PartialEq`\[_V0`Self`\] \{ `eq`: fn \(`left`: _V0, `right`: _V0\) -> return _L4core4Bool \}$/mu);
  assert.match(printed, /^fn _L4demo4main`main` \{_L4core9PartialEq\[i32\]\} /mu);
});

await test("builtins attributes belong to core, each on its own kind of declaration", () => {
  assert.throws(() => lower("#[builtins.implicit]\ncap Clock { fn now(): i32; }\nfn main(): i32 = 1\n"), /1:1: attribute builtins\.implicit is for the core library/u);
  assert.throws(misplaced("#[builtins.trap]\ncap Stop { fn stop(); }\n"), /unknown attribute builtins\.trap here/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.implicit] fn stop(); }\n"), /unknown attribute builtins\.implicit here/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.trap] fn stop(): i32; }\n"), /a trap operation's result is !/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.trap] fn stop(); }\n"), /a trap operation's result is !/u);
  assert.throws(misplaced("#[builtins.implicit]\ncap Stop { #[builtins.diverge] fn stop(): !; }\n"), /unknown attribute builtins\.diverge here/u);
  assert.throws(() => lower("#[builtins.implicit]\nfn main(): i32 = 1\n"), /unknown attribute builtins\.implicit here/u);
  assert.throws(() => lower("#[test]\nenum E { .a }\nfn main(): i32 = 1\n"), /only a cap, its operations or a fn take attributes/u);
  assert.throws(() => lower("#[test]\nfn t(x: i32) = ()\nfn main(): i32 = 1\n"), /a #\[test\] fn takes no type or value parameters and returns \(\)/u);
});

await test("a fn takes #[inline], #[inline(always)] or #[inline(never)], once", () => {
  assert.doesNotThrow(() => lower("#[inline] fn one(): i32 = 1\n#[inline(always)] fn two(): i32 = 2\n#[inline(never)] fn three(): i32 = 3\nfn main(): i32 = one() + two() + three()\n"));
  assert.throws(() => lower("#[inline(sometimes)] fn one(): i32 = 1\nfn main(): i32 = one()\n"), /1:1: inline takes always or never/u);
  assert.throws(() => lower("#[inline(always, never)] fn one(): i32 = 1\nfn main(): i32 = one()\n"), /1:1: inline takes always or never/u);
  assert.throws(() => lower("#[inline]\n#[inline(never)] fn one(): i32 = 1\nfn main(): i32 = one()\n"), /2:1: a fn takes one inline attribute/u);
  assert.throws(() => lower("#[test(x)]\nfn t() = ()\nfn main(): i32 = 1\n"), /1:1: attribute test takes no arguments/u);
  assert.throws(misplaced("#[builtins.implicit(x)]\ncap Stop { fn stop(); }\n"), /attribute builtins\.implicit takes no arguments/u);
});

// A method takes the inline attributes a fn does: `#[inline(always)] fn index(…)` in core's Vec.
await test("a method of an impl or a type takes the inline attributes, and an inline impl's fn takes none", () => {
  const point = "struct P { x: i32 }\ncap Get { fn get(self: Self): i32; }\n";
  assert.doesNotThrow(() => lower(`${point}impl P { #[inline] fn twice(self: Self): i32 = self.x + self.x; }\nimpl P: Get { #[inline(always)] fn get(self: P): i32 = self.x; }\nfn main(): i32 = { let p = P { x: 1 }; p.twice() + Get.get(p) }\n`));
  assert.throws(() => lower(`${point}impl P { #[test] fn twice(self: Self): i32 = self.x + self.x; }\nfn main(): i32 = 1\n`), /unknown attribute test here/u);
  assert.throws(() => lower(`${point}impl P { #[inline(sometimes)] fn twice(self: Self): i32 = self.x + self.x; }\nfn main(): i32 = 1\n`), /inline takes always or never/u);
  assert.throws(() => lower("cap Ask { fn ask(): i64; }\nfn main(): i64 = { with Ask { #[inline] fn ask(): i64 = 1; }; Ask.ask() }\n"), /an impl written in a with takes no attributes on its fns/u);
});

await test("an #[inline(always)] fn that recurses is an error at the fn", () => {
  assert.throws(() => lower("#[inline(always)] fn down(n: i32): i32 = match n == 0 { Bool.true => 0, Bool.false => down(n - 1) }\nfn main(): i32 = down(3)\n"), /fn down is #\[inline\(always\)\] but cannot be inlined: it calls itself/u);
});

// `a < b` calls core's lt, which is #[inline(always)]: its body takes the place of the call, so the with that hands it
// The integer's PartialOrd meets the perform directly and goes away (ltir.typ, 최적화).
await test("an integer comparison inlines core's lt and installs no handler", () => {
  const printed = lower("fn less(a: u8, b: u8): Bool = a < b\nfn main(): i32 = match less(1, 2) { Bool.true => 1, Bool.false => 0 }\n");
  const less = printed.split("\n\n").find((declaration) => declaration.startsWith("fn _L4demo4less"));
  assert.ok(less !== undefined);
  assert.doesNotMatch(less, /_L4core2lt[[(]/u);
  assert.doesNotMatch(less, /with /u);
});

await test("core.io's Read takes the stream and the caller's Bytes as mut, and a generic reader calls read by automut", async () => {
  const source = `import core
import core.io
struct Counter { reads: i32 }
impl Counter: io.Read {
  fn read(mut self: Counter, mut into: Bytes, most: usize): io.Filled = {
    self.reads = self.reads + 1;
    with AllocError = core.trap_on_oom();
    let mut seven = "7".into_bytes();
    into.append_within(mut seven, most);
    match self.reads < 3 { Bool.true => io.Filled.more, Bool.false => io.Filled.end }
  };
}
fn count[R: io.Read](mut r: R, mut b: Bytes): i32 = match r.read(mut b, 1) { io.Filled.more => 1 + count(mut r, mut b), _ => 0 }
fn main(): usize = { let mut c = Counter { reads: 0 }; let mut b = Bytes.with_capacity(4); let n = count(mut c, mut b); match n + c.reads == 5 { Bool.true => b.len(), Bool.false => 0 } }`;
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core: await readCoreModules() }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  // Each of the three reads appended a byte to the caller's Bytes; a usize is a number on JavaScript.
  const pushed = 3;
  assert.equal(module?.main(() => ({})), pushed);
});

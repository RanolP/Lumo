import assert from "node:assert/strict";
import { emit } from "#src/target/javascript.ts";
import { importEmitted } from "#src/target/emitted-module.ts";
import { print } from "#src/print.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";
import { toLtir } from "#src/compile.ts";

// A cap has its supers' operations as its own (lumo.typ, 상위 cap): what its instance holds, and which instance around a
// Requirement meets it.
const core = await readCore();
const lower = (source: string): string => print(toLtir(source, "lumo", { moduleName: "demo", core }));
const load = async (source: string): Promise<Awaited<ReturnType<typeof importEmitted>>> => {
  const code = emit(toLtir(source, "lumo", { moduleName: "demo", core }), { root: "demo" });
  const module = await importEmitted(`data:text/javascript,${encodeURIComponent(code)}`);
  return module;
};
// Whether main's Bool holds.
const holds = async (source: string): Promise<boolean> => {
  const module = await load(source);
  return module?.main(() => ({})) === true;
};

const caps = `cap List[T] { fn len(): usize; fn get{Raise[Missing]}(at: usize): T; }
cap Args: List[String] {}
cap Files: List[String] {}
fn count{List[String]}(): usize = List.len()
fn through{Args}(): usize = count()
impl three() = Args { fn len(): usize = 3; fn get(at: usize): String = "a"; }
impl none() = Args { fn len(): usize = 0; fn get(at: usize): String = Raise.raise(Missing); }
impl two() = Files { fn len(): usize = 2; fn get(at: usize): String = "f"; }
`;
const one = 'with List[String] { fn len(): usize = 1; fn get(at: usize): String = "x"; };';

await test("a cap's operations are performed by its name, and its instance is its super's where that is required", async () => {
  assert.ok(await holds(`${caps}fn main(): Bool = { with Args = three(); Args.len() + through() + List.len() == 9 }\n`));
  const printed = lower(`${caps}fn main{Args}(): usize = Args.len()\n`);
  assert.match(printed, /^cap _L4demo4Args`Args` \{ `len`: fn \(\) -> return usize, `get`: fn \{_L4core5Raise\[_L4core7Missing\]\} \(`at`: usize\) -> return String \}$/mu);
  assert.match(printed, /^fn _L4demo4main`main` \{_L4demo4Args\} /mu);
});

await test("an operation the super declares with effects performs them where the cap's is performed", async () => {
  const [named, bare] = ["Args.get(0)", "let s: String = List.get(0); s"].map((body) => `${caps}fn first{Args}(): Option[String] = { with Raise[Missing] = Option.capture(); ${body} }\nfn main(): Bool = { with Args = none(); match first() { Option.none => Bool.true, _ => Bool.false } }\n`);
  assert.ok(await holds(named));
  assert.ok(await holds(bare));
});

await test("choosing an impl for the super leaves an instance that holds one as it is", async () => {
  assert.ok(await holds(`${caps}fn main(): Bool = { with Args = three(); ${one} through() == 3 && count() == 1 && List.len() == 1 }\n`));
  // The innermost with that has an instance of List[String] gives it, whichever cap it was chosen for.
  assert.ok(await holds(`${caps}fn main(): Bool = { ${one} with Args = three(); count() == 3 }\n`));
});

await test("two instances one function received that both hold the super are an error, and their own names tell them apart", async () => {
  assert.throws(() => lower(`${caps}fn both{Args, Files}(): usize = List.len()\n`), /\{List\[String\]\} could be \{Args\} or \{Files\}'s; perform it by the cap's name/u);
  assert.throws(() => lower(`${caps}fn both{List[String], Args}(): usize = count()\n`), /\{List\[String\]\} could be \{List\[String\]\} or \{Args\}'s/u);
  assert.ok(await holds(`${caps}fn both{Args, Files}(): usize = Args.len() + Files.len()\nfn main(): Bool = { with Args = three(); with Files = two(); both() == 5 }\n`));
});

await test("a super reached by two paths is held once, and two operations of one name are an error", async () => {
  const diamond = `cap Base { fn id(): i32; }
cap Left: Base { fn left(): i32; }
cap Right: Base { fn right(): i32; }
cap Both: Left + Right {}
fn base{Base}(): i32 = Base.id()
fn left{Left}(): i32 = Left.id() + Left.left() + base()
fn all{Both}(): i32 = left() + Both.right() + Both.id() + base()
fn main(): Bool = { with Both { fn id(): i32 = 1; fn left(): i32 = 10; fn right(): i32 = 100; }; all() == 114 }
`;
  assert.ok(await holds(diamond));
  assert.throws(() => lower("cap A { fn go(): i32; }\ncap B { fn go(): i32; }\ncap C: A + B {}\nfn main(): i32 = 1\n"), /3:1: cap C has two operations named go/u);
  assert.throws(() => lower("cap A { fn go(): i32; }\ncap C: A { fn go(): i32; }\nfn main(): i32 = 1\n"), /2:1: cap C has two operations named go/u);
});

await test("an impl written in a with writes the super's operations too", () => {
  assert.throws(() => lower(`${caps}fn main(): usize = { with Args {}; Args.len() }\n`), /impl lacks fn len of Args/u);
});

await test("a cap declared before its super, a super over the cap's parameters and one with an associated type hold their operations", async () => {
  assert.ok(await holds("cap Named: Sized[String] { fn name(): String; }\ncap Sized[T] { fn size(of: T): i32; }\nfn size{Sized[String]}(): i32 = Sized.size(\"a\")\nfn f{Named}(): i32 = Named.size(Named.name()) + size()\nfn main(): Bool = { with Named { fn name(): String = \"n\"; fn size(of: String): i32 = 4; }; f() == 8 }\n"));
  assert.ok(await holds("cap Seq[T] { fn head(): T; }\ncap Stack[T]: Seq[T] { fn depth(): i32; }\nfn head{Seq[i32]}(): i32 = Seq.head()\nfn f{Stack[i32]}(): i32 = head() + Stack.head() + Stack.depth()\nfn main(): Bool = { with Stack[i32] { fn head(): i32 = 5; fn depth(): i32 = 1; }; f() == 11 }\n"));
  assert.ok(await holds("cap Plus { type Output; fn plus(left: Self, right: Self): Output; }\ncap Group: Plus[Self] { fn zero(of: Self): Self; }\nimpl i32: Group { fn plus(left: i32, right: i32): i32 = left + right; fn zero(of: i32): i32 = 0; }\nfn twice[T: Group](x: T): T = Plus.plus(x, Plus.plus(x, Group.zero(x)))\nfn main(): Bool = twice(4) == 8\n"));
});

await test("a super's fn! operation still aborts to the with that chose the cap's impl", async () => {
  const source = `cap Fail: Raise[String] { fn note(): i32; }
fn fails{Raise[String]}(): i32 = Raise.raise("no")
fn f{Fail}(at: i32): i32 = if at == 0 { Fail.note() } else { if at == 1 { Fail.raise("own") } else { fails() } }
fn code(at: i32): i32 = { with Fail { fn! raise(error: String): ! = abort 0 - 1; fn note(): i32 = 7; }; f(at) }
fn main(): Bool = code(0) == 7 && code(1) == 0 - 1 && code(2) == 0 - 1
`;
  assert.ok(await holds(source));
});

// The bound's Order holds the PartialOrd its impl was written with, so < and cmp agree whatever a with around chooses.
const order = `cap Order: PartialOrd { fn cmp(left: Self, right: Self): i32; }
impl i64: Order { fn partial_cmp(left: i64, right: i64): Option[Ordering] = PartialOrd.partial_cmp(left, right); fn cmp(left: i64, right: i64): i32 = if left < right { 0 - 1 } else { 1 }; }
impl descending() = i64: PartialOrd { fn partial_cmp(left: i64, right: i64): Option[Ordering] = if left == right { Option.some(Ordering.equal) } else { if right < left { Option.some(Ordering.less) } else { Option.some(Ordering.greater) } }; }
fn agree[T: Order](a: T, b: T): Bool = (a < b) == (Order.cmp(a, b) == 0 - 1)
`;
await test("a bound's super comes from the bound's impl, and UFCS finds an operation by the cap that declares it", async () => {
  assert.ok(await holds(`${order}fn main(): Bool = { with PartialOrd[i64] = descending(); agree(1, 2) && 2i64 < 1i64 }\n`));
  assert.ok(await holds(`${order}fn less[T: Order](a: T, b: T): Bool = match a.partial_cmp(b) { Option.some(Ordering.less) => Bool.true, _ => Bool.false }\nfn main(): Bool = less(1i64, 2i64)\n`));
  assert.ok(await holds(`${order}fn apply[T](f: box fn (T) -> Bool, x: T): Bool = f(x)\nfn less[T: Order](a: T, b: T): Bool = apply(fn (x: T): Bool = a < x, b)\nfn main(): Bool = less(1i64, 2i64)\n`));
});

await test("what makes a super's instance from a cap's is no export and no impl to choose", async () => {
  const module = await load(`${caps}fn main(): i32 = 1\n`);
  assert.deepEqual(Object.keys(module ?? {}).filter((name) => /^_|len|get/u.test(name)), []);
  assert.throws(() => lower(`${caps}fn main(): usize = { with List[String] = _I3(); List.len() }\n`), /impl _I3 is unnamed; a with chooses only a named impl/u);
});

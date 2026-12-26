// Contracts (lumo.typ, 계약): ensures, where and their conditions are parsed and typed, then refused until they can be
// Proved.
import type { Clause, Condition as SourceCondition } from "#src/lumo/syntax.ts";
import type { Condition, ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import { linkLmir, linkLumo } from "#src/link.ts";
import assert from "node:assert/strict";
import { counted } from "./counted-queries.ts";
import { emit } from "#src/target/javascript.ts";
import { emitC } from "#src/target/c.ts";
import { parse } from "./parsed.ts";
import { readCore } from "#src/core-files.ts";
import { test } from "node:test";

const core = { name: "core", package: "core", source: await readCore() };
const main = "fn main(): i32 = 1\n";
// Stands in for the proof of #70, which would otherwise refuse every contract.
const unproved = (): void => {
  // Nothing is proved.
};
const demo = (source: string): { readonly name: string; readonly package: string; readonly source: string } => ({ name: "demo", package: "demo", source: `${source}${main}` });

// The typed module a source makes, its contracts left unproved.
const elaborated = (source: string): ElaboratedModule => {
  const found: ElaboratedModule[] = [];
  linkLmir([demo(source), core], "demo", { prove: unproved, observe: (name, _key, elaborate) => { if (name === "demo") { found.push(elaborate()); } } });
  const module = found.at(-1);
  assert.ok(module);
  return module;
};
const accepted = (source: string): void => { elaborated(source); };
// The source is refused with the message at the text `at`, which starts its first line.
const refused = (source: string, at: string, message: Readonly<RegExp>): void => {
  const before = source.slice(0, source.indexOf(at)).split("\n");
  const place = `${before.length}:${(before.at(-1)?.length ?? 0) + 1}: `;
  assert.throws(() => { accepted(source); }, { message: new RegExp(`^${place}.*${message.source}`, "su") });
};

// A condition's shape, its terms left out.
const shape = (condition: SourceCondition): string => {
  switch (condition.kind) {
    case "holds": { return condition.term.kind === "identifier" ? condition.term.name : "term"; }
    case "same": { return "same"; }
    case "negated": { return `!${shape(condition.operand)}`; }
    case "both": { return `(${shape(condition.left)} && ${shape(condition.right)})`; }
    case "either": { return `(${shape(condition.left)} || ${shape(condition.right)})`; }
    case "implies": { return `(${shape(condition.premise)} -> ${shape(condition.conclusion)})`; }
    default: { const exhaustive: never = condition; return exhaustive; }
  }
};
const clauses = (ensures: readonly Clause[] | undefined): readonly string[] => (ensures ?? []).map((clause) => `${clause.name ?? "_"}: ${shape(clause.condition)}`);

const forms = `cap Counter { fn next(self: Self, x: i32): i32 ensures up: return > x, ensures x === x; fn same(self: Self): Self; }
struct Range { priv from: usize, priv to: usize } where from <= to
impl i32: Counter { fn next(self: i32, x: i32): i32 ensures return > x = x + 1; fn same(self: i32): i32 = self; }
impl Range { fn width(self: Self): usize ensures return <= self.to, ensures named: !(return > self.to) || return === 0 = self.to - self.from; }
fn id(x: i32): i32
  ensures same: return === x,
  ensures x > 0 -> return > 0
  = x
`;

await test("every clause form parses, and the body after = stays the body", () => {
  const [cap, struct, impl, methods, fn] = parse(forms).declarations;
  assert.ok(cap.kind === "capDeclaration" && struct.kind === "enumDeclaration" && impl.kind === "implDeclaration" && methods.kind === "typeImplDeclaration" && fn.kind === "functionDeclaration");
  assert.deepEqual(cap.operations.map((operation) => clauses(operation.ensures)), [["up: term", "_: same"], []]);
  assert.equal(struct.where?.kind, "holds");
  assert.deepEqual(impl.methods.map((method) => [clauses(method.ensures), method.body.kind]), [[["_: term"], "add"], [[], "identifier"]]);
  assert.deepEqual(methods.methods.map((method) => [clauses(method.ensures), method.body.kind]), [[["_: term", "named: (!term || same)"], "add"]]);
  assert.deepEqual([clauses(fn.ensures), fn.body.kind], [["same: same", "_: (term -> term)"], "identifier"]);
  accepted(forms);
});

await test("-> binds weakest and to the right", () => {
  const [fn] = parse("fn f(a: Bool, b: Bool, c: Bool, d: Bool): Bool ensures a && b -> c -> d = a\n").declarations;
  assert.ok(fn.kind === "functionDeclaration");
  assert.deepEqual(clauses(fn.ensures), ["_: ((a && b) -> (c -> d))"]);
});

await test("an ill-typed condition is an error at its place", () => {
  accepted("fn f(x: i32): i32 ensures x > 0 = x\n");
  refused("fn f(x: i32): i32 ensures x = x\n", "x = x", /type mismatch: expected Bool, got i32/u);
  accepted("fn f(x: i32, y: i32): i32 ensures x === y = x\n");
  refused("fn f(x: i32, y: i64): i32 ensures x === y = x\n", "y = x", /type mismatch: expected i32, got i64/u);
});

await test("an ill-typed return or clause name is an error at its place", () => {
  accepted("fn f(x: i32): Bool ensures return = x > 0\n");
  refused("fn f(x: i32): i32 ensures return = x\n", "return =", /type mismatch: expected Bool, got i32/u);
  accepted("fn f(x: i32): i32 ensures return === x = x\n");
  refused("fn f(x: i64): i32 ensures x === return = 1\n", "return =", /type mismatch: expected i64, got i32/u);
  refused("cap C { fn f(x: i32): i32 ensures x; }\n", "x;", /type mismatch: expected Bool, got i32/u);
  refused("struct S { x: i32 } where x\n", "x\n", /type mismatch: expected Bool, got i32/u);
  accepted("fn f(x: i32): i32 ensures a: x > 0, ensures b: x > 1 = x\n");
  refused("fn f(x: i32): i32 ensures a: x > 0, ensures a: x > 1 = x\n", "ensures a: x > 1", /duplicate clause name a/u);
});

// A fn whose with writes an impl's fn with the clause.
const written = (clause: string): string => `cap C { fn g(x: i32): i32; }
fn f(): i32 = {
  let n = 2000000000;
  let m = n + n;
  let y = { with C { fn g(x: i32): i32 ${clause}= x; }; C.g(m) };
  let later = y;
  later
}
`;

// A fn that leaves a type argument unfixed, beside a with whose fn has the clause.
const open = (clause: string): string => `cap C { fn g(x: i32): i32; }\nfn f(): i32 = { let v = Option.none; with C { fn g(x: i32): i32 ${clause}= x; }; 1 }\n`;

await test("a contract reads the types the body settled and decides none", () => {
  accepted(written(""));
  accepted(written("ensures n === 5 "));
  // Without the clause n is i32, so the clause cannot make it i64.
  refused(written("ensures n === 5i64 "), "5i64", /type mismatch: expected i32, got i64/u);
  // It sees the names its with sees, not one bound after.
  refused(written("ensures later > 0 "), "later > 0", /unknown name later/u);
  assert.throws(() => { accepted(open("")); }, /cannot infer type argument/u);
  assert.throws(() => { accepted(open("ensures v === Option.some(1) ")); }, /cannot infer type argument/u);
});

await test("an integer literal in a condition fits its type, as in a body", () => {
  accepted("fn f(x: u8): u8 ensures x > 255 || return === 2_55u8 = x\n");
  refused("fn f(x: u8): u8 ensures x > 300 = x\n", "300", /300 does not fit u8/u);
  refused("fn f(x: u8): u8 ensures x > 300u8 = x\n", "300u8", /300 does not fit u8/u);
  refused("fn f(x: i32): i32 ensures return === 99999999999999999999 = x\n", "999", /99999999999999999999 does not fit i32/u);
  refused("struct S { a: u8 } where a < 1000\n", "1000", /1000 does not fit u8/u);
  refused("cap C { fn f(x: u8): u8 ensures return < 256; }\n", "256", /256 does not fit u8/u);
});

// A condition with a with, whose fn has the body.
const holding = (body: string): string => `cap C { fn g(x: i32): i32; }\nfn f(mut y: i32): () ensures { with C { fn g(x: i32): i32 = ${body}; }; C.g(1) > 0 } = ()\n`;

await test("a condition's terms pass the checks a body's do", () => {
  accepted("fn f(x: i32): () ensures { let g = fn(): Bool = x > 0; Bool.true } = ()\n");
  assert.throws(() => { accepted("fn f(mut x: i32): () ensures { let g = fn(): Bool = x > 0; Bool.true } = ()\n"); }, /a closure cannot capture mut or let parameter x/u);
  accepted("fn b(n: i32): Bool = Bool.true\nfn f(): () ensures { let g = b; Bool.true } = ()\n");
  assert.throws(() => { accepted("fn b(mut n: i32): Bool = Bool.true\nfn f(): () ensures { let g = b; Bool.true } = ()\n"); }, /has mut or let parameters, so it is only called/u);
  assert.throws(() => { accepted("fn id[T](x: T): T = x\nstruct S { x: Bool } where { let g = id; g(x) }\n"); }, /only a global function name or a computation parameter is called directly/u);
  accepted(holding("x"));
  // Shapes the check must not refuse: a let parameter of an operation, and a clause that may abort its with.
  accepted("cap C { fn f(let x: i32): i32 ensures return > x; }\n");
  accepted("cap C { fn! g(x: i32): i32; }\nfn f(a: i32): Option[i32] = { with C abort Option[i32] { fn! g(x: i32): i32 ensures return > x = if x > 0 { x } else { abort Option.none }; }; Option.some(C.g(a)) }\n");
  assert.throws(() => { accepted(holding("{ y = x; x }")); }, /does not yet write mut or let places/u);
});

await test("a condition may be a match or an if whose arms give different Bools", () => {
  const either = "match x { 1 => Bool.true, _ => Bool.false }";
  accepted(`fn f(x: i32): i32 ensures ${either} = x\n`);
  accepted(`fn f(x: i32): i32 ensures x > 0 && ${either}, ensures ${either} === Bool.true = x\n`);
  accepted("fn f(x: i32): i32 ensures if x > 0 { Bool.true } else { Bool.false } = x\n");
  accepted("struct S { a: i32 } where match a { 1 => Bool.false, _ => Bool.true }\n");
  accepted(`cap C { fn g(x: i32): i32 ensures ${either}; }\n`);
});

await test("an ensures a with writes is kept, and its types are resolved", () => {
  const { functions } = elaborated("cap C { fn g(x: u8): u8; }\nfn f(): u8 = { with C { fn g(x: u8): u8 ensures return === 1 = x; }; C.g(1) }\n");
  const [block] = functions.flatMap((fn) => fn.body.kind === "block" && fn.body.result !== undefined ? [fn.body.result] : []);
  assert.ok(block.kind === "block");
  const condition = block.chosen?.[0]?.impl.inline?.[0]?.contract?.clauses[0]?.condition;
  assert.ok(condition?.kind === "same");
  assert.deepEqual([condition.left.type, condition.right.type], [{ kind: "integer", name: "u8" }, { kind: "integer", name: "u8" }]);
});

await test("return and field names are what a condition may read where it is written", () => {
  accepted("struct S { x: i32 } where x > 0\n");
  refused("struct S { x: i32 } where return > 0\n", "return", /return is written only in an ensures/u);
  refused("struct S { x: i32 } where y > 0\n", "y >", /unknown name y/u);
  accepted("fn f(x: i32): i32 ensures return > 0 = x\n");
  // `return` is no keyword: elsewhere it is a name like any other, and in an ensures it is the result a method is called on.
  accepted("fn f(return: i32): i32 = return\n");
  accepted("struct S { x: i32 }\nimpl S { fn get(self: Self): i32 = self.x; }\nfn f(s: S): S ensures return.get() === s.get() = s\n");
  refused("fn f(x: i32): i32 = return\n", "return", /return is written only in an ensures/u);
});

await test("=== and -> are written only in a condition", () => {
  accepted("fn f(x: i32): Bool ensures x === x, ensures (x > 0) -> x > 0 = x == x\n");
  refused("fn f(x: i32): Bool = x === x\n", "===", /[=]== is written only in a condition/u);
  refused("fn f(x: Bool): Bool = x -> x\n", "->", /-> is written only in a condition/u);
  refused("fn g(b: Bool): Bool = b\nfn f(x: i32): i32 ensures g(x === x) = x\n", "===", /[=]== is written only in a condition/u);
});

const ordered = `enum Light { .off, .on }
impl Light: PartialOrd { fn partial_cmp(left: Light, right: Light): Option[Ordering] = Option.none; }
fn less[T: PartialOrd](a: T, b: T): Bool = a < b
`;
const descending = "impl descending[T: PartialOrd]() = T: PartialOrd { fn partial_cmp(left: T, right: T): Option[Ordering] = PartialOrd.partial_cmp(right, left); }\n";

// The line of a declaration's first clause, its header being line 1.
const afterHeader = 2;
// The names of the impls each call of a condition resolved with; a requirement the enclosing bound meets is not listed.
const chosen = (condition: Condition): readonly (readonly (string | undefined)[])[] => {
  assert.ok(condition.kind === "holds");
  const call: Expression = condition.term;
  assert.ok(call.kind === "call");
  return [call.instances.map((resolution) => resolution.impl.name)];
};

await test("a condition records the impl each call resolved with, which {…} names", () => {
  const module = elaborated(`${ordered}${descending}fn f(x: Light): Bool
  ensures less{Light as PartialOrd}(x, x),
  ensures less{descending[Light]()}(x, x),
  ensures less{descending()}(x, x),
  ensures PartialOrd.partial_cmp{descending()}(x, x) === Option.none
  = Bool.true
fn g[T: PartialOrd](x: T): T ensures less{T as PartialOrd}(x, x), ensures less{descending[T]()}(x, x) = x
`);
  const [light, bounded] = ["f", "g"].map((name) => module.functions.find((fn) => fn.binding.name.endsWith(name) && fn.contract !== undefined)?.contract?.clauses ?? []);
  // The last clause compares what a call returns, so its condition is not itself a call.
  assert.deepEqual(light.filter((clause) => clause.condition.kind === "holds").flatMap((clause) => chosen(clause.condition)), [[undefined], ["descending"], ["descending"]]);
  assert.deepEqual(bounded.flatMap((clause) => chosen(clause.condition)), [[], ["descending"]]);
  // Each clause keeps its loc, counted from its declaration's first line.
  const lines = light.map((clause) => clause.loc.line);
  assert.deepEqual(lines, light.map((clause, index) => index + afterHeader));
});

await test("a call in a condition that more than one impl can meet names it", () => {
  accepted(`${ordered}fn f(x: Light): Bool ensures less(x, x), ensures x < x = Bool.true\n`);
  refused(`${ordered}${descending}fn f(x: Light): Bool ensures less(x, x) = Bool.true\n`, "less(x, x)", /more than one impl can meet \{PartialOrd\[Light\]\} in a condition: the unnamed impl, descending/u);
  refused(`${ordered}${descending}fn f[T: PartialOrd](x: T): T ensures less(x, x) = x\n`, "less(x, x)", /the enclosing bound, descending/u);
  // Outside a condition a named impl is chosen only by a with.
  accepted(`${ordered}${descending}fn f(x: Light): Bool = less(x, x)\n`);
  refused(`${ordered}fn f(x: Light): Bool = less{Light as PartialOrd}(x, x)\n`, "Light as", /only in a condition/u);
  refused(`${ordered}fn f(x: Light): Bool ensures less{Light as PartialEq}(x, x) = Bool.true\n`, "Light as", /this call requires no \{PartialEq\[Light\]\}/u);
  refused(`${ordered}fn f(x: Light): Bool ensures less{rising()}(x, x) = Bool.true\n`, "rising", /unknown impl rising/u);
});

// The impls a clause's call was recorded with, one for each requirement the bound does not meet.
const impls = (entries: string): readonly (string | undefined)[] => {
  const module = elaborated(`${ordered}${descending}fn two[T: PartialOrd, U: PartialOrd](a: T, b: U): Bool = a < a
fn f(x: Light): Bool ensures two{${entries}}(x, x) = Bool.true
`);
  return module.functions.flatMap((fn) => fn.contract?.clauses ?? []).flatMap((clause) => chosen(clause.condition).flat());
};

await test("entries for requirements of one instance fill them in declaration order", () => {
  assert.deepEqual(impls("descending(), Light as PartialOrd"), ["descending", undefined]);
  assert.deepEqual(impls("Light as PartialOrd, descending()"), [undefined, "descending"]);
  // One entry fills the first, and the second is still ambiguous.
  assert.throws(() => impls("descending()"), /more than one impl can meet \{PartialOrd\[Light\]\}/u);
  // An entry that two different instances could take names neither.
  const apart = `${ordered}${descending}enum Dark { .on }
impl Dark: PartialOrd { fn partial_cmp(left: Dark, right: Dark): Option[Ordering] = Option.none; }
fn two[T: PartialOrd, U: PartialOrd](a: T, b: U): Bool = a < a
fn g[T: PartialOrd, U: PartialOrd](a: T, b: U): Bool ensures two{descending()}(a, b) = Bool.true
`;
  refused(apart, "descending()}(a, b)", /could meet more than one requirement/u);
});

// A condition that calls within a closure.
const within = (call: string): string => `${ordered}${descending}fn f(x: Light): Bool ensures { let g = fn(): Bool = ${call}; Bool.true } = Bool.true\n`;

await test("a call in a closure in a condition is a condition's call", () => {
  accepted(within("less{descending()}(x, x)"));
  refused(within("less(x, x)"), "less(x, x); Bool", /more than one impl can meet/u);
});

await test("a record construction still reads as one in a condition", () => {
  accepted("struct P { x: i32 }\nfn f(p: P): P ensures return === P { x: 1 } = p\n");
});

await test("a well-typed contract is refused once every module is checked", () => {
  for (const source of ["fn f(x: i32): i32 ensures return === x = x\n", "struct S { x: i32 } where x > 0\n", "cap C { fn f(x: i32): i32 ensures return > x; }\n", "struct S { x: i32 }\nimpl S { fn get(self: Self): i32 ensures return === self.x = self.x; }\n", written("ensures return === x ")]) {
    assert.throws(() => linkLmir([demo(source), core], "demo"), /contracts cannot be proved yet/u);
  }
  linkLmir([demo("fn f(x: i32): i32 = x\n"), core], "demo");
  const util = { name: "demo.util", package: "demo", source: "fn f(x: i32): i32 ensures return === x = x\n" };
  const root = { name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = Bool.true\n" };
  // The importer's own type error comes first.
  assert.throws(() => linkLmir([root, util, core], "demo"), /type mismatch/u);
});

const emitted = (source: string): readonly string[] => {
  const program = linkLumo([{ name: "demo", package: "demo", source }, core], "demo", { prove: unproved });
  return [emit(program, { root: "demo" }), emitC(program, { root: "demo" })];
};

await test("contracts change neither the JavaScript nor the C", () => {
  const plain = "struct S { x: i32 }\nfn f(x: i32): i32 = x + 1\nfn main(): i32 = f(S { x: 1 }.x)\n";
  const contracted = plain
    .replace("struct S { x: i32 }", "struct S { x: i32 } where x > 0")
    .replace("fn f(x: i32): i32", "fn f(x: i32): i32 ensures return === x + 1, ensures f(x) > x");
  assert.deepEqual(emitted(contracted), emitted(plain));
});

// The condition's match arm is under a body key, which an interface drops from fns.
const matching = (value: string): { readonly name: string; readonly package: string; readonly source: string } => ({ name: "demo.util", package: "demo", source: `fn f(x: i32): i32 ensures match x { _ => x > ${value} } = x\n` });

await test("changing only an ensures checks the importing modules again", () => {
  const { queries, ran, reset } = counted();
  const root = { name: "demo", package: "demo", source: "import demo.util\nfn main(): i32 = util.f(1)\n" };
  linkLmir([root, matching("0"), core], "demo", { queries, prove: unproved });
  reset();
  linkLmir([root, matching("1"), core], "demo", { queries, prove: unproved });
  // Both the changed module and its importer.
  const relowered = 2;
  assert.equal(ran("lumo.lower").length, relowered);
});

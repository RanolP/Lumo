import type { ElaboratedModule, Expression } from "#src/lumo/typing/elaborated.ts";
import type { FunctionType, TypeParameter } from "#src/lumo/typing/types.ts";
import { TypeInference, substitute, typeName } from "#src/lumo/typing/types.ts";
import assert from "node:assert/strict";
import { corePrelude } from "./program.ts";
import { elaborate } from "#src/lumo/typing/elaborate.ts";
import { parse } from "#src/lumo/parse.ts";
import { test } from "node:test";

const prelude = await corePrelude(["u16"]);
const check = (source: string): ElaboratedModule => elaborate(parse(source), { defaultInteger: { kind: "integer", name: "i32" }, prelude });
const operands = (node: Expression): readonly Expression[] => node.kind === "call" ? node.arguments.map((argument) => argument.expression) : [];
const body = (source: string): Expression => check(source).functions.at(-1)?.body ?? assert.fail("expected a function");
const rejects = (source: string, message: Readonly<RegExp>): void => {
  assert.throws(() => check(source), { name: "LumoSyntaxError", message: new RegExp(`^\\d+:\\d+:.*${message.source}`, message.flags) });
};

await test("box i32 is rejected at its line and column", () => {
  assert.throws(() => check("\nfn bad(x: box i32) = ()"), { message: "2:11: box requires a computation type, got i32", loc: { line: 2, column: 11 } });
});
await test("register(double) retains computation in a value slot", () => {
  const expression = body("fn double() = () fn register(cb: box fn()) = () fn run() = register(double)");
  assert.equal(expression.kind, "call");
  assert.equal(expression.arguments[0].expression.mode, "computation");
  assert.equal(expression.arguments[0].slotMode, "value");
  assert.equal(expression.arguments[0].slotType.kind, "box");
});
await test("map(xs, double) retains computation in a computation slot", () => {
  const expression = body("enum List[T] { .nil, .cons(T, List[T]) } fn double(x: i32): i32 = x + x fn map(xs: List[i32], f: fn(i32) -> i32) = () fn run(xs: List[i32]) = map(xs, double)");
  assert.equal(expression.kind, "call");
  assert.equal(expression.arguments[1].expression.mode, "computation");
  assert.equal(expression.arguments[1].slotMode, "computation");
});
await test("an annotated integer literal takes its slot type", () => {
  const expression = body("fn run(): u16 = { let x: u16 = 1; x }");
  assert.equal(expression.kind, "block");
  assert.equal(typeName(expression.type), "u16");
  const [statement] = expression.statements;
  assert.equal(statement.kind, "let");
  assert.equal(typeName(statement.value.type), "u16");
});
await test("integer assignment never converts implicitly", () => {
  rejects("fn run() = { let a: u8 = 1; let b: u16 = a; }", /expected u16, got u8/u);
});
await test("addition rejects mixed integer operands", () => {
  rejects("fn run(): u8 = { let a: u8 = 1; let b: u16 = 2; a + b }", /expected u8, got u16/u);
});
await test("a literal without a slot uses the configured default integer", () => {
  const expression = elaborate(parse("fn run() = { let x = 1; }"), { defaultInteger: { kind: "integer", name: "u64" } }).functions[0].body;
  assert.equal(expression.kind, "block");
  const [statement] = expression.statements;
  assert.equal(statement.kind, "let");
  assert.equal(typeName(statement.value.type), "u64");
});
await test("generic id instantiates its result from 1u8", () => {
  const expression = body("fn id[T](x: T): T = x fn run(): u8 = id(1u8)");
  assert.equal(expression.kind, "call");
  assert.equal(typeName(expression.type), "u8");
  assert.deepEqual(expression.typeArguments.map(typeName), ["u8"]);
});
await test("nested recursive patterns report a missing example", () => {
  rejects("enum List[T] { .nil, .cons(T, List[T]) } fn run[T](xs: List[T]) = match xs { List.nil => (), List.cons(_, List.nil) => () }", /missing case: List\.cons\(_, List\.cons\(_, _\)\)/u);
});
await test("nested recursive patterns cover all lists", () => {
  check("enum List[T] { .nil, .cons(T, List[T]) } fn run[T](xs: List[T]) = match xs { List.nil => (), List.cons(_, List.nil) => (), List.cons(_, List.cons(_, _)) => () }");
});
await test("named patterns support field patterns and rest in any order", () => {
  check("enum Option { .none, .some(i32) } enum Shape { .rect { w: Option, h: i32 } } fn run(s: Shape): i32 = match s { Shape.rect { w: Option.some(x), .. } => x, Shape.rect { h, w: Option.none } => h }");
});
await test("an effectful call requires its enclosing effect", () => {
  rejects("enum Log {} fn log{Log}() = () fn run() = log()", /requires unnamed effect \{Log\}/u);
  check("enum Log {} fn log{Log}() = () fn run{Log}() = log()");
});
await test("field access needs a one-variant enum and a field of its form", () => {
  check("struct P { x: i32 } struct M(i32) enum E { .v { a: i32 } } fn run(p: P, m: M, e: E): (i32, i32, i32) = (p.x, m.0, e.a)");
  rejects("enum S { .a { w: i32 }, .b { w: i32 } } fn run(s: S): i32 = s.w", /field w requires a tuple or a one-variant enum, got S; use match/u);
  rejects("struct P { x: i32 } fn run(p: P): i32 = p.z", /P has no field z/u);
  rejects("struct P { x: i32 } fn run(p: P): i32 = p.0", /P has no position 0/u);
  rejects("struct M(i32) fn run(m: M): i32 = m.x", /M has no field x/u);
  rejects("struct U fn run(): U = U()", /written without \(\) or \{\}/u);
  rejects("struct P {}", /written without \(\) or \{\}/u);
});
await test("UFCS finds one function per call, never a free one, for a receiver whose type is known", () => {
  rejects("fn run(a: u8, b: u8) = a.f(b)", /u8 has no function f/u);
  rejects("enum B { .f, .t } fn not(b: B): B = b fn run(b: B): B = b.not()", /a free function is not called as a.not\(\)/u);
  rejects("cap A { fn go(self: Self): i32; } cap B { fn go(self: Self): i32; } impl i32: A { fn go(self: i32): i32 = 1; } impl i32: B { fn go(self: i32): i32 = 2; } fn run(x: i32): i32 = x.go()", /could be A.go or B.go/u);
  rejects("cap A { fn go(self: Self): i32; } impl twice() = i32: A { fn go(self: i32): i32 = 1; } fn run(x: i32): i32 = x.go()", /i32 has no function go/u);
  rejects("cap A { fn go(self: Self): i32; } impl i32: A { fn go(self: i32): i32 = 1; } fn run(): i32 = 1.go()", /the receiver's type must be known/u);
  rejects("cap A { fn make(let self: Self); } impl i32: A { fn make(let self: i32) = { self = 1; }; } fn run(x: i32) = x.make()", /takes its first parameter as let/u);
});
await test("sequential lets shadow earlier lets and params with distinct resolved bindings", () => {
  const module = check("fn run(x: u8): u16 = { let before = x; let x: u16 = 1; let x: u16 = x + 1; { let x: u16 = x + 1; x } }");
  const [fn] = module.functions;
  assert.equal(fn.body.kind, "block");
  const [before, first, second] = fn.body.statements;
  assert.ok(before.kind === "let" && before.value.kind === "reference");
  assert.ok(first.kind === "let" && second.kind === "let");
  assert.equal(before.value.binding, fn.parameters[0]);
  assert.equal(operands(second.value).map((left) => left.kind === "reference" ? left.binding : left).at(0), first.binding);
  assert.notEqual(first.binding, second.binding);
});
await test("named construction orders fields by the definition for lowering", () => {
  const expression = body("enum Pair { .p { a: u8, b: u16 } } fn run(): Pair = Pair.p { b: 2, a: 1 }");
  assert.equal(expression.kind, "variant");
  assert.deepEqual(expression.fields.map((field) => typeName(field.expression.type)), ["u8", "u16"]);
});
await test("boxed callbacks can be called and passed to computation slots", () => {
  check("fn consume(f: fn()) = f() fn run(cb: box fn()) = { cb(); consume(cb) }");
});
await test("closures retain their typed parameters and capture bindings", () => {
  check("fn consume(f: fn(i32) -> i32) = () fn run(x: i32) = consume(fn(y: i32): i32 = x + y)");
});
await test("recursive and mutually recursive signatures resolve before bodies", () => {
  check("enum A { .a(B) } enum B { .end, .b(A) } fn first(x: u8): u8 = second(x) fn second(x: u8): u8 = first(x)");
});
await test("generic constructors infer from context and their fields", () => {
  check("enum Option[T] { .none, .some(T) } fn run(): Option[u8] = Option.some(1)");
  check("enum Option[T] { .none, .some(T) } fn run(): Option[u8] = Option.none");
});
await test("generic literals use concrete constraints from another argument", () => {
  check("fn choose[T](a: T, b: T): T = a fn run(): u8 = choose(1, 2u8)");
});
await test("positional rest patterns and redundant arms are accepted", () => {
  check("enum List[T] { .nil, .cons(T, List[T]) } fn run[T](xs: List[T]) = match xs { List.nil => (), List.cons(x, ..) => (), _ => () }");
});
await test("omitted results are unit and signatures are checked", () => {
  rejects("fn run() = 1", /integer literal requires an integer type/u);
  rejects("fn run(x: u8): u16 = x", /expected u16, got u8/u);
});
await Promise.all(([
  ["top-level names", "enum A {} fn A() = ()", /duplicate top-level/u],
  ["variants", "enum A { .a, .a }", /duplicate variant/u],
  ["params", "fn run(x: u8, x: u8) = ()", /duplicate parameter/u],
  ["type params", "fn run[T, T]() = ()", /duplicate type parameter/u],
  ["names", "fn run() = missing", /unknown name/u],
  ["types", "fn run(x: Absent) = ()", /unknown type/u],
  ["variants lookup", "enum A { .a } fn run(): A = A.b", /unknown variant/u],
  ["call arity", "fn f(x: u8) = () fn run() = f()", /wrong arity/u],
  ["type arity", "enum A[T] { .a(T) } fn run(x: A) = ()", /wrong type arity/u],
  ["unknown fields", "enum A { .a { x: u8 } } fn run(): A = A.a { y: 1 }", /unknown field/u],
  ["missing fields", "enum A { .a { x: u8, y: u8 } } fn run(): A = A.a { x: 1 }", /missing named fields/u],
  ["duplicate fields", "enum A { .a { x: u8 } } fn run(): A = A.a { x: 1, x: 2 }", /duplicate field/u],
  ["missing pattern fields", "enum A { .a { x: u8, y: u8 } } fn run(x: A) = match x { A.a { x } => () }", /missing named fields/u],
  ["arrays", "fn run(x: [u8; 1]) = ()", /not yet supported in elaboration/u],
  ["string prefixes", 'fn run() = { b"hello"; }', /string prefix b is not yet supported in elaboration/u],
  ["string interpolation", 'fn run(x: u8) = { "#(x)"; }', /string interpolation is not yet supported in elaboration/u],
  ["String redefinition", "enum String { .a }", /redefining built-in type String/u],
  ["String mismatch", 'fn run(): u8 = "1"', /type mismatch|expected u8/u],
  ["projections", "fn run(x: A.B) = ()", /unknown type A/u],
  ["data computations", "enum A { .a(fn()) }", /requires box/u],
  ["unconstrained generics", "enum Option[T] { .none } fn run() = { let x = Option.none; }", /cannot infer type argument/u],
] as const).map(async ([name, source, message]: readonly [string, string, Readonly<RegExp>]) => { await test(`located errors for ${name}`, () => { rejects(source, message); }); }));
await test("named construction retains source evaluation order separately from field layout", () => {
  const expression = body("enum Pair { .p { a: u8, b: u16 } } fn left(): u8 = 1 fn right(): u16 = 2 fn run(): Pair = Pair.p { b: right(), a: left() }");
  assert.equal(expression.kind, "variant");
  assert.deepEqual(expression.fieldEvaluationOrder, [1, 0]);
  assert.deepEqual(expression.fields.map((field) => typeName(field.slotType)), ["u8", "u16"]);
});
await test("wrong arity with no arguments points at the call", () => {
  assert.throws(() => check("fn f(x: u8) = ()\nfn run() = f()"), { loc: { line: 2, column: 12 } });
});
await test("nested generic inference is resolved in let bindings and every later reference", () => {
  const expression = body("enum Option[T] { .none, .some(T) } fn id[T](x: T): T = x fn run(): Option[u8] = { let x = id(Option.some(1u8)); x }");
  assert.equal(expression.kind, "block");
  const [statement] = expression.statements;
  assert.equal(statement.kind, "let");
  assert.equal(expression.result?.kind, "reference");
  assert.equal(statement.binding, expression.result.binding);
  assert.equal(typeName(statement.value.type), "Option[u8]");
  assert.equal(typeName(expression.result.type), "Option[u8]");
});
await test("call arguments remain in source order for lowering", () => {
  const expression = body("fn first(): u8 = 1 fn second(): u16 = 2 fn use(a: u8, b: u16) = () fn run() = use(first(), second())");
  assert.equal(expression.kind, "call");
  assert.deepEqual(expression.arguments.map((argument) => typeName(argument.expression.type)), ["u8", "u16"]);
});
await test("generic effect instances are checked after argument inference", () => {
  check("enum Log[T] {} fn emit[T]{Log[T]}(value: T) = () fn run{Log[u8]}() = emit(1u8)");
  rejects("enum Log[T] {} fn emit[T]{Log[T]}(value: T) = () fn run{Log[u16]}() = emit(1u8)", /requires unnamed effect \{Log\[u8\]\}/u);
});
await test("a closure's effects belong to its own body and are checked when called", () => {
  check("enum Log {} fn log{Log}() = () fn run() = { let callback = fn{Log}() = log(); }");
  rejects("enum Log {} fn log{Log}() = () fn run() = { let callback = fn{Log}() = log(); callback() }", /requires unnamed effect/u);
});
await test("boxed closures can be returned and used through their declared type", () => {
  check("fn make(x: i32): box fn(i32) -> i32 = fn(y: i32): i32 = x + y fn run(): i32 = make(1)(2)");
});
await test("generic function types compare type parameters by binding rather than spelling", () => {
  check("fn id[T](x: T): T = x fn use(f: fn[U](U) -> U) = () fn run() = use(id)");
});
await test("missing examples account for combinations across several fields", () => {
  rejects("enum Bit { .on, .off } enum Pair { .p(Bit, Bit) } fn run(p: Pair) = match p { Pair.p(Bit.on, _) => (), Pair.p(_, Bit.on) => () }", /Pair\.p\(Bit.off, Bit.off\)/u);
});
await test("generic function unification terminates for identical and swapped bound parameters", () => {
  const loc = { line: 1, column: 1 };
  const firstParameter: TypeParameter = { kind: "parameter", name: "A", loc };
  const secondParameter: TypeParameter = { kind: "parameter", name: "B", loc };
  const original: FunctionType = { kind: "function", typeParameters: [firstParameter, secondParameter], parameters: [firstParameter, secondParameter], effects: [], result: firstParameter };
  const inference = new TypeInference();
  assert.doesNotThrow(() => { inference.unify(original, substitute(original, new Map()), loc); });
  assert.doesNotThrow(() => { inference.unify(original, { ...original, typeParameters: [secondParameter, firstParameter], parameters: [secondParameter, firstParameter], result: secondParameter }, loc); });
  assert.throws(() => { inference.unify(original, { ...original, result: secondParameter }, loc); }, /expected A, got B/u);
});
await test("passing generic functions through a generic value slot reports box rather than recursion", () => {
  rejects("fn id[T](x: T): T = x fn keep[A](a: A, b: A) = () fn run() = keep(id, id)", /needs box/u);
});
await test("inferred enum type arguments cannot store unboxed computations", () => {
  rejects("enum Option[T] { .none, .some(T) } fn double() = () fn run() = { let o = Option.some(double); }", /needs box/u);
});
await test("written enum type arguments cannot contain unboxed computations", () => {
  rejects("enum Option[T] { .none, .some(T) } fn run(o: Option[fn()]) = ()", /needs box/u);
});
await test("generic function type arguments cannot return unboxed computations", () => {
  rejects("fn double() = () fn id[T](x: T): T = x fn run() = { let f = id(double); }", /needs box/u);
});
await test("boxed computations remain valid written and inferred type arguments", () => {
  check("enum Option[T] { .none, .some(T) } fn id[T](x: T): T = x fn run(cb: box fn(), o: Option[box fn()]) = { let f = id(cb); let wrapped = Option.some(cb); }");
});
await test("a later integer operand constrains literals in nested additions", () => {
  const expression = body("fn run(x: u8) = { let y = (1 + 1) + x; }");
  const [statement] = expression.kind === "block" ? expression.statements : [];
  assert.ok(statement.kind === "let");
  const [inner] = operands(statement.value);
  assert.deepEqual([statement.binding.type, ...operands(inner).map((operand) => operand.type)].map((type) => typeName(type)), ["u8", "u8", "u8"]);
});
await test("nested generic arguments constrain earlier unsuffixed literals", () => {
  const expression = body("enum Option[T] { .none, .some(T) } fn choose[T](a: T, b: T): T = a fn run() = { let o = choose(Option.some(1), Option.some(2u8)); }");
  assert.equal(expression.kind, "block");
  const [statement] = expression.statements;
  assert.ok(statement.kind === "let" && statement.value.kind === "call");
  const first = statement.value.arguments[0].expression;
  assert.equal(first.kind, "variant");
  assert.equal(typeName(statement.binding.type), "Option[u8]");
  assert.equal(typeName(first.fields[0].expression.type), "u8");
});
await test("unconstrained literals default through generic type arguments", () => {
  const expression = body("fn id[T](x: T): T = x fn run() = { let x = id(1); }");
  assert.equal(expression.kind, "block");
  const [statement] = expression.statements;
  assert.equal(statement.kind, "let");
  assert.equal(typeName(statement.binding.type), "i32");
});
await test("generic call effects use literal types after defaulting and later constraints", () => {
  check("enum Log[T] {} fn emit[T]{Log[T]}(x: T): T = x fn run{Log[i32]}() = { let x = emit(1); }");
  check("enum Log[T] {} fn emit[T]{Log[T]}(x: T): T = x fn choose[T](a: T, b: T): T = a fn run{Log[u8]}() = { let x = choose(emit(1), 2u8); }");
  rejects("enum Log[T] {} fn emit[T]{Log[T]}(x: T): T = x fn run{Log[u16]}() = { let x = emit(1); }", /requires unnamed effect \{Log\[i32\]\}/u);
});
await test("an unsuffixed literal cannot resolve to an enum type", () => {
  rejects("enum Token { .token } fn run() = { let x: Token = 1; }", /integer literal requires an integer type/u);
});

await test("fieldless variant calls parse unresolved and fail at elaboration", () => {
  const source = parse("enum E { .b }\nfn f(): E = E.b()");
  assert.equal(source.declarations[1].kind, "functionDeclaration");
  assert.equal(source.declarations[1].body.kind, "dottedCall");
  assert.throws(() => elaborate(source, { defaultInteger: { kind: "integer", name: "i32" } }), {
    name: "LumoSyntaxError", loc: { line: 2, column: 13 },
    message: "2:13: a variant without fields is written without () or {}",
  });
});
await test("variants retain bare, populated and rest field forms", () => {
  check("enum E { .b, .p(i32), .n { x: i32 } } fn bare(): E = E.b fn positional(): E = E.p(1) fn named(): E = E.n { x: 1 } fn patterns(e: E) = match e { E.b => (), E.p(x) => (), E.n { x } => (), E.p(..) => (), E.n { .. } => () }");
});

await test("prefix match takes a full subject and remains an addition operand", () => {
  const [first, second] = parse("fn f() = match a + b { _ => 1 } fn g() = match a { _ => 1 } + b").declarations;
  assert.equal(first.kind, "functionDeclaration");
  assert.equal(first.body.kind, "match");
  assert.equal(first.body.subject.kind, "add");
  assert.deepEqual(first.body.loc, { line: 1, column: 10 });
  assert.equal(second.kind, "functionDeclaration");
  assert.equal(second.body.kind, "add");
  assert.equal(second.body.left.kind, "match");
});
await test("prefix match nests as another match subject", () => {
  const [node] = parse("fn f() = match match a { _ => b } { _ => 1 }").declarations;
  assert.equal(node.kind, "functionDeclaration");
  assert.equal(node.body.kind, "match");
  assert.equal(node.body.subject.kind, "match");
});
await Promise.all([
  "match (S.r { w: 1 }) { S.r { w } => w }",
  "match id(S.r { w: 1 }) { S.r { w } => w }",
  "match S.r { _ => 1 }",
  "match { S.r { w: 1 } } { S.r { w } => w, }",
  "match S.r { _ => S.r { w: 1 } }",
  "match a + S.r { _ => 1 }",
].map(async (source) => { await test(`match scrutinee construction boundary: ${source}`, () => {
  assert.doesNotThrow(() => parse(`enum S { .r { w: u8 } } fn f(): u8 = ${source}`));
}); }));
await test("parenthesized named-field match subject elaborates", () => {
  check("enum S { .r { w: u8 } } fn f(): u8 = match (S.r { w: 1 }) { S.r { w } => w }");
});
await Promise.all([
  "match S.r { w: 1 } { _ => 1 }", "x match { _ => 1 }",
  // The Langue grammar reads the arms' `{` as a second record.
  "match fn(): S = S.r { w: 1 } { _ => 1 }",
].map(async (source) => { await test(`rejected match syntax: ${source}`, () => {
  assert.throws(() => parse(`fn f() = ${source}`), { name: "LumoSyntaxError" });
}); }));

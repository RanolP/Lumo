import type { Declaration, Expression } from "#src/lumo/syntax.ts";
import assert from "node:assert/strict";
import { parse } from "./parsed.ts";
import { test } from "node:test";

const declaration = (source: string): Declaration => {
  const [node] = parse(source).declarations;
  return node;
};
const expression = (source: string): Expression => {
  const node = declaration(`fn test() = ${source}`);
  assert.equal(node.kind, "functionDeclaration");
  return node.body;
};

await test("enum List retains recursive type arguments and positional variants", () => {
  const node = declaration("enum List[T] { .nil, .cons(T, priv List[T]) }");
  assert.equal(node.kind, "enumDeclaration");
  assert.equal(node.typeParameters[0].name, "T");
  assert.equal(node.variants[0].fields.kind, "unitFields");
  const [, { fields }] = node.variants;
  assert.equal(fields.kind, "positionalFields");
  const [{ priv: open }, { priv: hidden, type: recursive }] = fields.fields;
  assert.equal(recursive.kind, "nameType");
  assert.deepEqual([open, hidden, recursive.name], [false, true, "List"]);
  assert.equal(recursive.arguments[0].kind, "nameType");
});

await test("named enum fields and record construction retain field order", () => {
  const node = declaration("enum Shape { .rect { w: i32, priv h: i32 } }");
  assert.equal(node.kind, "enumDeclaration");
  const [{ fields }] = node.variants;
  assert.equal(fields.kind, "namedFields");
  assert.deepEqual(fields.fields.map((field) => [field.priv, field.name]), [[false, "w"], [true, "h"]]);
  const value = expression("Shape.rect { w: 1, h: 2 }");
  assert.equal(value.kind, "recordConstruction");
  assert.deepEqual(value.fields.map((field) => field.name), ["w", "h"]);
});

await test("register has a boxed function parameter and implicit unit result", () => {
  const node = declaration("fn register(cb: box fn()) = ()");
  assert.equal(node.kind, "functionDeclaration");
  assert.equal(node.result.kind, "unitType");
  assert.equal(node.body.kind, "unit");
  const [parameter] = node.parameters;
  assert.equal(parameter.name, "cb");
  assert.equal(parameter.type.kind, "boxType");
  assert.equal(parameter.type.type.kind, "functionType");
  assert.equal(parameter.type.type.result.kind, "unitType");
});

await test("id preserves explicit result and identifier body", () => {
  const node = declaration("fn id(v: Vec): Vec = v");
  assert.equal(node.kind, "functionDeclaration");
  assert.deepEqual(node.result, { kind: "nameType", name: "Vec", arguments: [], loc: { line: 1, column: "fn id(v: Vec): ".length + 1 } });
  assert.equal(node.body.kind, "identifier");
});

await test("generic function keeps unnamed effects and named effect parameters", () => {
  const node = declaration("fn swap[A]{Log}(a: State[A], b: State[A]) = a");
  assert.equal(node.kind, "functionDeclaration");
  assert.equal(node.typeParameters[0].name, "A");
  assert.equal(node.effects[0].kind, "nameType");
  assert.deepEqual(node.parameters.map((parameter) => parameter.name), ["a", "b"]);
  assert.equal(node.parameters[0].type.kind, "nameType");
});

await test("associated-type projection parses in the Add function signature", () => {
  const node = declaration("fn f[L, R]{Add[L, R]}(a: L, b: R): Add[L, R].Output = a + b");
  assert.equal(node.kind, "functionDeclaration");
  assert.equal(node.result.kind, "projectionType");
  assert.equal(node.result.member, "Output");
  assert.equal(node.result.base.kind, "nameType");
  assert.equal(node.result.base.name, "Add");
  assert.deepEqual(node.result.base.arguments.map((type) => type.kind), ["nameType", "nameType"]);
  assert.deepEqual(node.result.loc, { line: 1, column: "fn f[L, R]{Add[L, R]}(a: L, b: R): ".length + 1 });
  assert.equal(node.body.kind, "add");
});

await test("type projections repeat inside a boxed parameter", () => {
  const node = declaration("fn use(x: box A.B.C) = ()");
  assert.equal(node.kind, "functionDeclaration");
  const [{ type }] = node.parameters;
  assert.equal(type.kind, "boxType");
  assert.equal(type.type.kind, "projectionType");
  assert.equal(type.type.member, "C");
  assert.equal(type.type.base.kind, "projectionType");
  assert.equal(type.type.base.member, "B");
  assert.deepEqual(type.type.loc, type.type.base.loc);
  assert.equal(type.type.base.base.kind, "nameType");
});

await test("function types accept optional parameter names, generics, effects and arrows", () => {
  const node = declaration("fn use(cb: fn[T]{Log}(x: T, i32) -> T) = ()");
  assert.equal(node.kind, "functionDeclaration");
  const [{ type }] = node.parameters;
  assert.equal(type.kind, "functionType");
  assert.equal(type.typeParameters[0].name, "T");
  assert.deepEqual(type.parameters.map((parameter) => parameter.name), ["x", undefined]);
  assert.equal(type.effects[0].kind, "nameType");
  assert.equal(type.result.kind, "nameType");
});

await test("array and slice types preserve length, nested application and explicit unit", () => {
  const node = declaration("fn arrays(a: [List[i32]; 12], b: [i32]): () = ()");
  assert.equal(node.kind, "functionDeclaration");
  const [fixed, slice] = node.parameters;
  assert.equal(fixed.type.kind, "arrayType");
  assert.equal(fixed.type.length?.text, "12");
  assert.equal(fixed.type.element.kind, "nameType");
  assert.equal(slice.type.kind, "arrayType");
  assert.equal(slice.type.length, undefined);
  assert.equal(node.result.kind, "unitType");
  assert.equal(node.body.kind, "unit");
});

await test("blocks keep two lets, annotations and trailing addition", () => {
  const node = expression("{ let a = 1; let b: i32 = 2; a + b }");
  assert.equal(node.kind, "block");
  assert.deepEqual(node.statements.map((statement) => statement.kind), ["let", "let"]);
  const [first, second] = node.statements;
  assert.equal(first.kind, "let");
  assert.equal(first.type, undefined);
  assert.equal(second.kind, "let");
  assert.equal(second.type?.kind, "nameType");
  assert.equal(node.result?.kind, "add");
});

await test("empty and semicolon-terminated blocks have no trailing value", () => {
  for (const source of ["{}", "{ f(x); }", "{ let x = 1; }"]) {
    const node = expression(source);
    assert.equal(node.kind, "block");
    assert.equal(node.result, undefined);
  }
});

await test("match retains rest drops, nested variant patterns and wildcard", () => {
  const node = expression("match xs { List.cons(x, ..) => x, List.nil => 0, List.cons(List.nil, _) => 1 }");
  assert.equal(node.kind, "match");
  const [cons, , nested] = node.arms;
  assert.equal(cons.pattern.kind, "variantPattern");
  assert.equal(cons.pattern.fields.kind, "positionalFields");
  assert.ok(cons.pattern.fields.rest);
  assert.equal(cons.pattern.fields.fields[0].kind, "variablePattern");
  assert.equal(nested.pattern.kind, "variantPattern");
  assert.equal(nested.pattern.fields.kind, "positionalFields");
  assert.deepEqual(nested.pattern.fields.fields.map((field) => field.kind), ["variantPattern", "wildcardPattern"]);
});

await test("named patterns combine nested variants, shorthand and remaining-field drops", () => {
  const node = expression("match xs { Shape.rect { w: Option.some(x), h, .. } => x }");
  assert.equal(node.kind, "match");
  const [{ pattern }] = node.arms;
  assert.equal(pattern.kind, "variantPattern");
  assert.equal(pattern.fields.kind, "namedFields");
  const [width, height] = pattern.fields.fields;
  assert.equal(width.pattern.kind, "variantPattern");
  assert.deepEqual(width.pattern.path, ["Option", "some"]);
  assert.deepEqual(height.pattern, { kind: "variablePattern", name: "h", loc: height.loc });
  assert.ok(pattern.fields.rest);
});

await test("match takes the full left-associative addition as its subject", () => {
  const node = expression("match a + b + c { x => x }");
  assert.equal(node.kind, "match");
  assert.equal(node.subject.kind, "add");
  assert.equal(node.subject.left.kind, "add");
  assert.equal(node.subject.right.kind, "identifier");
});

await test("parentheses can place a match inside addition", () => {
  const node = expression("a + (match b { _ => c })");
  assert.equal(node.kind, "add");
  assert.equal(node.right.kind, "match");
});

await test("closure argument keeps annotation and full addition body", () => {
  const node = expression("map(xs, fn(x: i32): i32 = x + 1)");
  assert.equal(node.kind, "call");
  const [, closure] = node.arguments;
  assert.equal(closure.kind, "closure");
  assert.equal(closure.parameters[0].name, "x");
  assert.equal(closure.result.kind, "nameType");
  assert.equal(closure.body.kind, "add");
});

await test("closures retain generic parameters, effects and local let placement", () => {
  const node = expression("{ let f = fn[T]{Log}(x: T) = x; f(1) }");
  assert.equal(node.kind, "block");
  const [binding] = node.statements;
  assert.equal(binding.kind, "let");
  assert.equal(binding.value.kind, "closure");
  assert.equal(binding.value.typeParameters[0].name, "T");
  assert.equal(binding.value.effects[0].kind, "nameType");
  assert.equal(binding.value.result.kind, "unitType");
});

await test("UFCS and variant calls share unresolved dotted-call structure", () => {
  for (const source of ["a.f(b)", "Option.some(x)"]) {
    const node = expression(source);
    assert.equal(node.kind, "dottedCall");
    assert.equal(node.receiver.kind, "identifier");
    assert.equal(node.arguments[0].kind, "identifier");
  }
  assert.equal(expression("Option.none").kind, "dottedAccess");
});

await test("calls and dotted access chain before addition without reordering arguments", () => {
  const node = expression("pkg.value.f(g(x), h(y))(z) + b");
  assert.equal(node.kind, "add");
  assert.equal(node.left.kind, "call");
  assert.equal(node.left.callee.kind, "dottedCall");
  assert.equal(node.left.callee.receiver.kind, "dottedAccess");
  assert.deepEqual(node.left.callee.arguments.map((arg) => arg.kind), ["call", "call"]);
});

await test("string interpolation recursively parses expressions and retains literal metadata", () => {
  const node = expression('sql#"before##(f(x) + 1)after"#');
  assert.equal(node.kind, "string");
  assert.equal(node.prefix, "sql");
  assert.equal(node.hashes, "#");
  assert.deepEqual(node.parts.map((part) => part.kind), ["literal", "interpolation", "literal"]);
  const [, part] = node.parts;
  assert.equal(part.kind, "interpolation");
  assert.equal(part.expression.kind, "add");
  assert.equal(part.expression.loc.column, 'fn test() = sql#"before##('.length + 1);
});

await test("nested interpolation and numeric spellings survive parsing", () => {
  const node = expression('"#(f("#(x)"))"');
  assert.equal(node.kind, "string");
  const [part] = node.parts;
  assert.equal(part.kind, "interpolation");
  assert.equal(part.expression.kind, "call");
  assert.equal(part.expression.arguments[0].kind, "string");
  for (const text of ["10_00u32", "1e-4f32", "3.1"]) {
    const number = expression(text);
    assert.ok(number.kind === "integer" || number.kind === "real");
    assert.equal(number.text, text);
  }
});

await test("imports retain paths, aliases and source locations", () => {
  const node = parse("import pkg.inner\nenum A { .a }\nfn id(v: A): A = v");
  assert.deepEqual(node.loc, { line: 1, column: 1 });
  assert.deepEqual(node.declarations.map((item) => item.loc), [{ line: 1, column: 1 }, { line: 2, column: 1 }, { line: 3, column: 1 }]);
  const [imported] = node.declarations;
  assert.deepEqual(imported, { kind: "importDeclaration", path: ["pkg", "inner"], alias: undefined, loc: { line: 1, column: 1 } });
  assert.deepEqual([declaration('import "pkg.inner-module" as inner'), declaration('import "pkg.inner"')], [{ kind: "importDeclaration", path: ["pkg", "inner-module"], alias: "inner", loc: { line: 1, column: 1 } }, { kind: "importDeclaration", path: ["pkg", "inner"], alias: undefined, loc: { line: 1, column: 1 } }]);
  for (const source of ['import "pkg.inner-module"', "import pkg.inner as x", 'import "pkg.#(x)"', 'import "pkg..inner"']) { assert.throws(() => parse(source), (error: unknown) => error instanceof Error && error.message.startsWith("1:") && error.message.includes(":")); }
  assert.deepEqual(parse("").declarations, []);
});

const errors: readonly (readonly [string, string, string, string])[] = [
  ["unexpected declaration", "\n", "let x = 1", "expected 'fn', 'enum', 'struct', 'cap', 'impl', 'ext', 'type', 'import', '#[', found 'let'"],
  ["missing declaration name", "\nfn ", "()", "expected `ident`, found '('"],
  ["missing parameter colon", "\nfn f(x ", "i32)", "expected ':', found `ident`"],
  ["missing list separator", "\nfn f(x: i32 ", "y: i32)", "expected ',', found `ident`"],
  ["missing declaration body at EOF", "fn f()", "", "expected '=', found the end of the input"],
  ["missing declaration body before next declaration", "\nfn f() ", "fn g() = ()", "expected '=', found 'fn'"],
  ["missing projection member", "\nfn f(): Add[L, R].", "= x", "expected `ident`, found a byte no token matches"],
  ["missing expression", "\nfn f() = ", ";", "expected 'fn', 'match', 'abort', 'if', `ident`, `lit.number`, `string.open`, `raw.open`, '(', '{', '#{', '!', '-', found ';'"],
  ["missing let semicolon", "\nfn f() = { let x = 1 ", "}", "expected ';', found '}'"],
  ["missing block end", "\nfn f() = { x ", "y }", "expected ';' or '}' after an expression"],
  ["invalid array length", "\nfn f(x: [i32; ", "n]) = ()", "expected an integer array length"],
  ["missing type", "\nfn f(x: ", ")", "expected 'fn', 'box', `ident`, '(', '[', '!', found ')'"],
  ["empty named construction", "\nfn f(): E = E.b {", "}", "a variant without fields is written without () or {}"],
  ["empty positional declaration", "\nenum E { .b(", ") }", "a variant without fields is written without () or {}"],
  ["empty named declaration", "\nenum E { .b {", "} }", "a variant without fields is written without () or {}"],
  ["empty positional pattern", "\nfn f() = match e { E.b(", ") => () }", "a variant without fields is written without () or {}"],
  ["empty named pattern", "\nfn f() = match e { E.b {", "} => () }", "a variant without fields is written without () or {}"],
  ["missing variant dot", "\nenum E { ", "v }", "expected '}', found `ident`"],
  ["missing named field colon", "\nenum E { .v { x ", "i32 } }", "expected ':', found `ident`"],
  ["missing match arrow", "\nfn f() = match x { _ ", "x }", "expected '=>', found `ident`"],
  ["invalid pattern", "\nfn f() = match x { ", "\"a\" => x }", "expected '}', found `string.open`"],
  ["rest must be last", "\nfn f() = match x { E.v(.., ", "x) => x }", "expected the end of the pattern list after '..'"],
  ["named rest must be last", "\nfn f() = match x { E.v { .., ", "x } => x }", "expected the end of the pattern list after '..'"],
  ["missing named field pattern", "\nfn f() = match xs { Shape.rect { w: ", "} => x }", "expected 'mut', '_', `ident`, `lit.number`, '(', '-', found '}'"],
  ["missing closure equals", "\nfn f() = fn(x: i32) ", "x", "expected '=', found `ident`"],
  ["missing dotted member", "\nfn f() = x.", "()", "expected `ident`, `position`, found a byte no token matches"],
  ["bare dot after a number", "\nfn f() = 1.", ")", "expected `ident`, `position`, found a byte no token matches"],
  ["interpolation trailing tokens", "\nfn f() = \"#(x ", "y)\"", "expected ')', found `ident`"],
  ["interpolation missing operand", "\nfn f() = \"#(x + ", ")\"", "expected 'fn', 'match', 'abort', 'if', `ident`, `lit.number`, `string.open`, `raw.open`, '(', '{', '#{', '!', '-', found ')'"],
  ["raw interpolation missing operand", "\nfn f() = ##\"###(x + ", ")\"##", "expected 'fn', 'match', 'abort', 'if', `ident`, `lit.number`, `string.open`, `raw.open`, '(', '{', '#{', '!', '-', found ')'"],
  ["empty interpolation", "\nfn f() = \"#(", ")\"", "expected 'fn', 'match', 'abort', 'if', `ident`, `lit.number`, `string.open`, `raw.open`, '(', '{', '#{', '!', '-', found ')'"],
  ["EOF after trailing trivia", "\nfn f() =\n  ", "", "expected 'fn', 'match', 'abort', 'if', `ident`, `lit.number`, `string.open`, `raw.open`, '(', '{', '#{', '!', '-', found the end of the input"],
  ["string cannot act as identifier", "\nfn ", "\"x\"", "expected `ident`, found `string.open`"],
  ["record after a call", "\nfn f() = f() ", "{ w: 1 }", "only a name or a dotted name builds a record, such as Point { x: 1 } or Shape.Circle { r: 1 }"],
  ["record after a parenthesized expression", "\nfn f() = (x) ", "{ w: 1 }", "only a name or a dotted name builds a record, such as Point { x: 1 } or Shape.Circle { r: 1 }"],
  ["record after a record", "\nfn f() = S.r { w: 1 } ", "{ w: 1 }", "only a name or a dotted name builds a record, such as Point { x: 1 } or Shape.Circle { r: 1 }"],
];

await Promise.all(errors.map(async ([name, before, after, message]) => { await test(`syntax error location: ${name}`, () => {
    const lines = before.split("\n");
    const loc = { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
    assert.throws(() => parse(before + after), {
      name: "LumoSyntaxError", loc, message: `${loc.line}:${loc.column}: ${message}`,
    });
  }); }));


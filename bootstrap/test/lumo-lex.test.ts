import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import assert from "node:assert/strict";
import { lex } from "#src/lumo/lex/lexer.ts";
import { test } from "node:test";

await test("Lumo lexes the settled swap signature into parser tokens", () => {
  const tokens = lex("fn swap[A](a: State[A], b: State[A])");
  assert.deepEqual(tokens.map((token) => [token.kind, token.text]), [
    ["keyword", "fn"], ["identifier", "swap"], ["punctuation", "["], ["identifier", "A"], ["punctuation", "]"],
    ["punctuation", "("], ["identifier", "a"], ["punctuation", ":"], ["identifier", "State"], ["punctuation", "["],
    ["identifier", "A"], ["punctuation", "]"], ["punctuation", ","], ["identifier", "b"], ["punctuation", ":"],
    ["identifier", "State"], ["punctuation", "["], ["identifier", "A"], ["punctuation", "]"], ["punctuation", ")"],
  ]);
  assert.deepEqual(tokens[1].loc, { line: 1, column: "fn ".length + 1 });
});

await test("Lumo identifiers use Unicode code points and NFC with UTF-16 locations", () => {
  assert.deepEqual(lex("a$b 값 가 가 𐐀x $").map((token) => token.text), ["a$b", "값", "가", "가", "𐐀x", "$"]);
  assert.deepEqual(lex("𐐀x 값")[1].loc, { line: 1, column: "𐐀x ".length + 1 });
  assert.deepEqual(lex("가 가")[1].loc, { line: 1, column: "가 ".length + 1 });
});

await test("Lumo skips nested block and line comments while preserving newlines as whitespace", () => {
  assert.deepEqual(lex("/* a /* b */ c */ let // ignored\n x;\n값").map((token) => token.text), ["let", "x", ";", "값"]);
  assert.deepEqual(lex("// ignored\n x")[0].loc, { line: "\n".length + 1, column: " ".length + 1 });
  assert.deepEqual(lex(""), []);
  assert.throws(() => lex("\n /* outer /* inner */"), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === "\n".length + 1 && error.loc.column === " ".length + 1);
});

await test("Lumo distinguishes keywords and wildcard from longer identifiers", () => {
  assert.deepEqual(lex("fn enum let match import box lets _ _x fn!").map((token) => [token.kind, token.text]), [
    ["keyword", "fn"], ["keyword", "enum"], ["keyword", "let"], ["keyword", "match"], ["keyword", "import"], ["keyword", "box"],
    ["identifier", "lets"], ["wildcard", "_"], ["identifier", "_x"], ["keyword", "fn"], ["punctuation", "!"],
  ]);
  assert.deepEqual(lex("as").map((token) => [token.kind, token.text]), [["keyword", "as"]]);
  assert.deepEqual(lex("mut ext priv").map((token) => [token.kind, token.text]), [["keyword", "mut"], ["keyword", "ext"], ["keyword", "priv"]]);
});

await test("Lumo chooses longest punctuation and keeps every settled delimiter", () => {
  const text = "=> -> .. . = ( ) [ ] { } , ; : + !";
  assert.deepEqual(lex(text).map((token) => token.text), text.split(" "));
  assert.ok(lex(text).every((token) => token.kind === "punctuation"));
});

await test("Lumo string interpolation contains nested tokens at original source locations", () => {
  const [token] = lex('\n "a#(f(x))b"');
  assert.ok(token.kind === "string");
  assert.deepEqual(token.parts.map((part) => part.kind === "literal" ? part.value : part.tokens.map((nested) => nested.text)), ["a", ["f", "(", "x", ")"], "b"]);
  const [, part] = token.parts;
  assert.ok(part.kind === "interpolation");
  assert.deepEqual(part.tokens[0].loc, { line: "\n".length + 1, column: ' "a#('.length + 1 });
});

await test("Lumo recursively lexes strings inside interpolation at original locations", () => {
  const [outer] = lex('"#(f("#(x)"))"');
  assert.ok(outer.kind === "string");
  const [expression] = outer.parts;
  assert.ok(expression.kind === "interpolation");
  const inner = expression.tokens.find((nested) => nested.kind === "string");
  assert.ok(inner?.kind === "string");
  const [innerPart] = inner.parts;
  assert.ok(innerPart.kind === "interpolation");
  assert.equal(innerPart.tokens[0].text, "x");
  assert.deepEqual(innerPart.tokens[0].loc, { line: 1, column: '"#(f("#('.length + 1 });
});

await test("Lumo dispatches numbers and ordinary, prefixed, and raw strings through the scanners", () => {
  assert.deepEqual(lex('1u32 1e-4f32 "x" b"x" sql"x" regex#"x"# 값"x"').map((token) => token.kind), ["integer", "real", "string", "string", "string", "string", "string"]);
  const [token] = lex('sql#"a##(x)b"#');
  assert.ok(token.kind === "string");
  assert.equal(token.prefix, "sql");
  assert.equal(token.text, 'sql#"a##(x)b"#');
  const [, part] = token.parts;
  assert.ok(part.kind === "interpolation");
  assert.deepEqual(part.tokens[0].loc, { line: 1, column: 'sql#"a##('.length + 1 });
  assert.deepEqual(lex("1..2").map((item) => item.text), ["1", "..", "2"]);
  assert.deepEqual(lex("1.max(2)").map((item) => [item.kind, item.text]), [["integer", "1"], ["punctuation", "."], ["identifier", "max"], ["punctuation", "("], ["integer", "2"], ["punctuation", ")"]]);
});

await test("Lumo unknown characters and interpolation errors report original Loc", () => {
  for (const [source, before] of [["\n  @", "  "], ["\n  𐐀 @", "  𐐀 "], ['\n "a#(@)"', ' "a#(']]) {
    assert.throws(() => lex(source), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === "\n".length + 1 && error.loc.column === before.length + 1);
  }
});

await test("F1 keywords and wildcard before quotes remain separate from strings", () => {
  assert.deepEqual(lex('x match"a"').map((token) => token.kind), ["identifier", "keyword", "string"]);
  for (const word of ["fn", "enum", "let", "match", "import", "box", "as", "_"]) {
    const tokens = lex(`${word}"x"`);
    assert.deepEqual(tokens.map((token) => token.kind), [word === "_" ? "wildcard" : "keyword", "string"]);
    assert.equal(tokens[0].text, word);
  }
});

await test("F2 interpolation closes on punctuation tokens outside comments and nested strings", () => {
  const source = '"#(f(/* ) */ x))"';
  const [literal] = lex(source);
  assert.ok(literal.kind === "string");
  assert.equal(literal.text, source);
  assert.equal(literal.parts.length, 1);
  const [part] = literal.parts;
  assert.ok(part.kind === "interpolation");
  assert.deepEqual(part.tokens.map((token) => token.text), ["f", "(", "x", ")"]);
  assert.equal(part.text, "f(/* ) */ x)");
});

await test("Pattern_White_Space separates tokens, only LF and CRLF end lines, other spaces are rejected", () => {
  assert.deepEqual(lex("a \t\n\u000B\u000C\r\u0085\u200E\u200F\u2028\u2029b").map((token) => token.text), ["a", "b"]);
  // U+2028 and a lone \r must not end a line, or error lines drift from what editors show.
  assert.deepEqual(lex("a\r\nb\u2028c\rd").map((token) => [token.text, token.loc]), [["a", { line: 1, column: 1 }], ["b", { line: 2, column: 1 }], ["c", { line: 2, column: 3 }], ["d", { line: 2, column: 5 }]]);
  for (const character of ["\u00A0", "\u3000", "\uFEFF", "\u202E"]) {
    assert.throws(() => lex(`\n a${character}b`), (error: unknown) => error instanceof LumoSyntaxError && error.message.includes("unexpected character") && error.loc.line === "\n".length + 1 && error.loc.column === " a".length + 1);
  }
  assert.deepEqual(lex("// c\rb\u2028c\nnext").map((token) => [token.text, token.loc]), [["next", { line: "\n".length + 1, column: 1 }]]);
});

await test("F4 Unicode and dollar numeric suffixes fail just like ASCII UDL suffixes", () => {
  for (const suffix of ["abc", "값", "$", "𐐀", "u32값"]) {
    assert.throws(() => lex(`\n 1${suffix}`), (error: unknown) => error instanceof LumoSyntaxError && error.message.includes("numeric suffix is not yet specified") && error.loc.line === "\n".length + 1 && error.loc.column === " 1".length + 1);
  }
});

await test("Lumo lex decodes escapes into one literal without introducing interpolation", () => {
  const source = String.raw`"a\n\t\u{1F600}\#(x)"`;
  const tokens = lex(source);
  assert.equal(tokens.length, 1);
  const [token] = tokens;
  assert.ok(token.kind === "string");
  assert.equal(token.text, source);
  assert.deepEqual(token.parts, [{ kind: "literal", raw: String.raw`a\n\t\u{1F600}\#(x)`, value: "a\n\t😀#(x)", loc: { line: 1, column: 2 } }]);
});

await test("Lumo lex reports unknown and invalid Unicode escapes at the backslash", () => {
  for (const raw of [String.raw`\q`, String.raw`\u{D800}`, String.raw`\u{DFFF}`, String.raw`\u{}`, String.raw`\u{1234567}`, String.raw`\u{110000}`, String.raw`\u{xyz}`, String.raw`\u{12`, String.raw`\u`]) {
    for (const before of ['"', '\n  "abc']) {
      assert.throws(() => lex(`${before}${raw}"`), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === (before.startsWith("\n") ? "\n".length + 1 : 1) && error.loc.column === before.length - before.lastIndexOf("\n") && error.message.includes(raw === String.raw`\q` ? String.raw`unknown escape \q` : "invalid unicode escape"));
    }
  }
});

await test("Lumo lex preserves unknown UDL escapes and decodes known byte escapes", () => {
  const [regex, bytes] = lex(String.raw`regex"\d\n" b"\n"`);
  assert.ok(regex.kind === "string");
  assert.ok(bytes.kind === "string");
  assert.deepEqual(regex.parts, [{ kind: "literal", raw: String.raw`\d\n`, value: undefined, loc: { line: 1, column: 7 } }]);
  assert.deepEqual(bytes.parts.map((part) => part.kind === "literal" && part.value), ["\n"]);
});

await test("Lumo chained tuple positions stay separate from real literals and UFCS", () => {
  assert.deepEqual(lex("t.0.1 0.1 a.f(b) Option.some").map((token) => [token.kind, token.text]), [
    ["identifier", "t"], ["punctuation", "."], ["position", "0"], ["punctuation", "."], ["position", "1"],
    ["real", "0.1"], ["identifier", "a"], ["punctuation", "."], ["identifier", "f"], ["punctuation", "("], ["identifier", "b"], ["punctuation", ")"],
    ["identifier", "Option"], ["punctuation", "."], ["identifier", "some"],
  ]);
  for (const source of ["t.0_1", "t.0i32", "t.1e2"]) {
    assert.throws(() => lex(source), /tuple position requires an unsuffixed decimal integer without separators/u);
  }
  assert.equal(lex("type")[0].kind, "keyword");
});

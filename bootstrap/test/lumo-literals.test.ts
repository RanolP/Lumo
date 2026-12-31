import { LumoSyntaxError } from "#src/lumo/syntax-error.ts";
import assert from "node:assert/strict";
import { createSourceReader } from "#src/lumo/lex/source-reader.ts";
import { scanNumber } from "#src/lumo/lex/numbers.ts";
import { scanString } from "#src/lumo/lex/strings.ts";
import { test } from "node:test";

// An interpolation's text up to its closing `)`, past nested parentheses and the strings inside it, as the reader skips it.
const scanInterpolation: Parameters<typeof scanString>[1] = (reader) => {
  for (let depth = 1; depth > 0;) {
    const next = reader.peek();
    if (next === "") { throw new LumoSyntaxError(reader.loc(), "unterminated single-line string"); }
    if (next === '"') { scanString(reader, scanInterpolation); } else { reader.take(); }
    depth += next === "(" ? 1 : -(next === ")" ? 1 : 0);
  }
  return [];
};

await test("Lumo spec numbers retain their spelling and classify exponents as real", () => {
  for (const text of ["1", "3", "4", "6", "10_00_00"]) {
    assert.deepEqual(scanNumber(createSourceReader(text)), { kind: "integer", text, suffix: "", loc: { line: 1, column: 1 } });
  }
  for (const text of ["3.1", "1e-2", "1e+4", "1.4", "1e2", "1e+2"]) {
    assert.deepEqual(scanNumber(createSourceReader(text)), { kind: "real", text, suffix: "", loc: { line: 1, column: 1 } });
  }
  for (const suffix of ["u8", "u16", "u32", "u64", "i8", "i16", "i32", "i64", "usize", "isize"]) {
    assert.equal(scanNumber(createSourceReader(`1${suffix}`)).suffix, suffix);
  }
  assert.deepEqual(scanNumber(createSourceReader("1e-4f32")), { kind: "real", text: "1e-4f32", suffix: "f32", loc: { line: 1, column: 1 } });
});

await test("Lumo spec rejects missing decimal digits and integer suffixes on reals at their source location", () => {
  for (const [text, column] of [[".3", 1], ["1e2u32", "1e2".length + 1], ["1e+", "1e+".length + 1], ["1e-", "1e-".length + 1], ["1_", "1".length + 1], ["1udl", "1".length + 1]] satisfies readonly (readonly [string, number])[]) {
    assert.throws(() => scanNumber(createSourceReader(text)), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === 1 && error.loc.column === column);
  }
});

await test("Lumo spec ordinary, byte, and UDL strings retain literal fragments", () => {
  for (const prefix of ["", "b", "sql"]) {
    const text = `${prefix}"asdf"`;
    const literal = scanString(createSourceReader(text), scanInterpolation);
    assert.equal(literal.prefix, prefix);
    assert.equal(literal.text, text);
    assert.deepEqual(literal.parts.map((part) => part.kind === "literal" && part.value), ["asdf"]);
  }
  assert.deepEqual(scanString(createSourceReader('"#fff"'), scanInterpolation).parts.map((part) => part.kind === "literal" && part.raw), ["#fff"]);
  const escaped = scanString(createSourceReader(String.raw`"\#(x)"`), scanInterpolation);
  assert.deepEqual(escaped.parts.map((part) => part.kind === "literal" && part.value), ["#(x)"]);
});

await test("Lumo spec raw delimiters select interpolation width and preserve backslashes", () => {
  for (const hashes of ["#", "##"]) {
    const text = `regex${hashes}"\\n#(literal)${hashes}#(x)end"${hashes}`;
    const literal = scanString(createSourceReader(text), scanInterpolation);
    assert.equal(literal.text, text);
    assert.equal(literal.prefix, "regex");
    assert.equal(literal.hashes, hashes);
    assert.deepEqual(literal.parts.map((part) => [part.kind, part.kind === "literal" ? part.raw : part.text]), [["literal", String.raw`\n#(literal)`], ["interpolation", "x"], ["literal", "end"]]);
  }
});

await test("Lumo interpolation retains expressions with nested parentheses and strings", () => {
  const literal = scanString(createSourceReader('"before #(call(x, ")")) after"'), scanInterpolation);
  assert.deepEqual(literal.parts.map((part) => [part.kind, part.kind === "literal" ? part.raw : part.text]), [["literal", "before "], ["interpolation", 'call(x, ")")'], ["literal", " after"]]);
});

await test("Lumo scanner interpolation recognizes astral identifiers on its shared reader", () => {
  const source = '"#(𐐀)"';
  const literal = scanString(createSourceReader(source), scanInterpolation);
  const [part] = literal.parts;
  assert.ok(part.kind === "interpolation");
  assert.equal(literal.text, source);
  assert.equal(part.text, "𐐀");
});

await test("Lumo strings reject unterminated single-line forms with Loc", () => {
  for (const [text, column, message] of [
    ['"abc', '"abc'.length + 1, /unterminated/u],
    ['"a\nb"', '"a'.length + 1, /unterminated/u],
    ['b"a\rb"', 'b"a'.length + 1, /unterminated/u],
    ['#"a"', '#"a"'.length + 1, /unterminated/u],
    ['"#(x', '"#(x'.length + 1, /unterminated/u],
  ] satisfies readonly (readonly [string, number, RegExp])[]) {
    assert.throws(() => scanString(createSourceReader(text), scanInterpolation), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === 1 && error.loc.column === column && message.test(error.message));
  }
});

await test("Lumo readers preserve token boundaries and track subsequent-line error locations", () => {
  const reader = createSourceReader('\n  1e2u32');
  reader.take();
  reader.take();
  reader.take();
  assert.throws(() => scanNumber(reader), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === "\n".length + 1 && error.loc.column === "  1e2".length + 1);
});

await test("Lumo scanners preserve token boundaries and reader EOF", () => {
  const tokens = createSourceReader('1u32 "x"');
  assert.equal(scanNumber(tokens).text, "1u32");
  assert.equal(tokens.take(), " ");
  assert.equal(scanString(tokens, scanInterpolation).text, '"x"');
  assert.equal(tokens.peek(), "");
  assert.equal(tokens.take(), "");
  assert.deepEqual(tokens.loc(), { line: 1, column: '1u32 "x"'.length + 1 });
});

await test("Lumo unescapes hashes independently of the following character", () => {
  for (const [raw, value] of [[String.raw`\#a`, "#a"], [String.raw`\#fff`, "#fff"], [String.raw`\#\#(x)`, "##(x)"]]) {
    const literal = scanString(createSourceReader(`"${raw}"`), scanInterpolation);
    const [part] = literal.parts;
    assert.ok(part.kind === "literal");
    assert.equal(part.value, value);
    assert.equal(part.raw, raw);
    assert.equal(literal.parts.length, 1);
  }
});

await test("Lumo unknown escapes preserve raw fragments with no unescape result in prefixed strings", () => {
  for (const prefix of ["b", "sql", "regex"]) {
    for (const raw of [String.raw`\d`, String.raw`\d\n`, String.raw`before\d after`, String.raw`\d\#(x)after`]) {
      const literal = scanString(createSourceReader(`${prefix}"${raw}"`), scanInterpolation);
      const [part] = literal.parts;
      assert.ok(part.kind === "literal");
      assert.equal(part.value, undefined);
      assert.equal(part.raw, raw);
      assert.equal(literal.text, `${prefix}"${raw}"`);
    }
  }
});

await test("Lumo absent fragment values stay absent across interpolation while raw strings keep backslashes", () => {
  const literal = scanString(createSourceReader(String.raw`sql"before\d#(x)after"`), scanInterpolation);
  assert.deepEqual(literal.parts.map((part) => part.kind === "literal" ? [part.raw, part.value] : part.text), [[String.raw`before\d`, undefined], "x", ["after", "after"]]);
  const raw = scanString(createSourceReader(String.raw`#"\t\d\#(x)"#`), scanInterpolation);
  assert.deepEqual(raw.parts.map((part) => part.kind === "literal" && [part.raw, part.value]), [[String.raw`\t\d\#(x)`, String.raw`\t\d\#(x)`]]);
});

await test("Lumo rejects separators in exponent and fraction digits at the underscore", () => {
  for (const [text, before] of [["1e1_0", "1e1"], ["1e+1_0", "1e+1"], ["1e-1_0", "1e-1"], ["1_000.5_0", "1_000.5"]]) {
    assert.throws(() => scanNumber(createSourceReader(text)), (error: unknown) => error instanceof LumoSyntaxError && /not yet specified/u.test(error.message) && error.loc.line === 1 && error.loc.column === before.length + 1);
  }
});

await test("Lumo permits only a float type's suffix on a literal with a fraction", () => {
  for (const literal of ["3.1f32", "3.1f64", "1e-4f32", "3.25e2f64"]) {assert.equal(scanNumber(createSourceReader(literal)).suffix, literal.slice(-"f32".length));}
  for (const [suffix, message] of [["u32", /cannot have an integer suffix/u], ["i32", /cannot have an integer suffix/u], ["udl", /not yet specified/u]] as const) {
    assert.throws(() => scanNumber(createSourceReader(`3.1${suffix}`)), (error: unknown) => error instanceof LumoSyntaxError && message.test(error.message) && error.loc.line === 1 && error.loc.column === "3.1".length + 1);
  }
});

await test("Lumo default escapes decode while preserving their spelling for every prefix", () => {
  const raw = String.raw`\n\r\t\\\"\0\#\u{1F600}`;
  for (const prefix of ["", "b", "regex"]) {
    const literal = scanString(createSourceReader(`${prefix}"${raw}"`), scanInterpolation);
    assert.deepEqual(literal.parts, [{ kind: "literal", raw, value: '\n\r\t\\"\0#😀', loc: { line: 1, column: prefix.length + '"'.length + 1 } }]);
    assert.equal(literal.text, `${prefix}"${raw}"`);
  }
});

await test("Lumo Unicode escapes accept scalar boundaries and one to six hex digits", () => {
  for (const [digits, value] of [["0", "\0"], ["000041", "A"], ["d7ff", "\uD7FF"], ["E000", "\uE000"], ["10FFFF", "\u{10FFFF}"]]) {
    const raw = `\\u{${digits}}`;
    const literal = scanString(createSourceReader(`"${raw}"`), scanInterpolation);
    assert.deepEqual(literal.parts, [{ kind: "literal", raw, value, loc: { line: 1, column: '"'.length + 1 } }]);
  }
});

await test("Lumo invalid Unicode escapes retain raw text in prefixed strings", () => {
  for (const raw of [String.raw`\u{D800}`, String.raw`\u{DFFF}`, String.raw`\u{110000}`, String.raw`\u{}`, String.raw`\u{1234567}`, String.raw`\u{xyz}`, String.raw`\u{12`, String.raw`\u`, String.raw`\uX`]) {
    for (const prefix of ["b", "regex"]) {
      const literal = scanString(createSourceReader(`${prefix}"${raw}"`), scanInterpolation);
      assert.deepEqual(literal.parts, [{ kind: "literal", raw, value: undefined, loc: { line: 1, column: prefix.length + '"'.length + 1 } }]);
      assert.equal(literal.text, `${prefix}"${raw}"`);
    }
  }
});

await test("Lumo escaped quotes bind independently of prefixes and malformed Unicode", () => {
  for (const prefix of ["", "b", "regex"]) {
    const raw = String.raw`a\"\#(x)`;
    const literal = scanString(createSourceReader(`${prefix}"${raw}"`), scanInterpolation);
    assert.deepEqual(literal.parts.map((part) => part.kind === "literal" && part.value), ['a"#(x)']);
  }
  const literal = scanString(createSourceReader(String.raw`regex"\u{\"\#(x)"`), scanInterpolation);
  assert.deepEqual(literal.parts.map((part) => part.kind === "literal" && [part.raw, part.value]), [[String.raw`\u{\"\#(x)`, undefined]]);
});

await test("Lumo Unicode escape text cannot cross a single-line string boundary", () => {
  for (const prefix of ["", "regex"]) {
    for (const newline of ["\n", "\r"]) {
      const source = `${prefix}"\\u{41${newline}}"`;
      assert.throws(() => scanString(createSourceReader(source), scanInterpolation), (error: unknown) => error instanceof LumoSyntaxError && error.loc.line === 1);
    }
  }
});

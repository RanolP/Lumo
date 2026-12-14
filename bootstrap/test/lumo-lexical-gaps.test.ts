import assert from "node:assert/strict";
import { parse } from "#src/lumo/parse.ts";
import { test } from "node:test";

// The spec's lexical rules the Langue lexer once could not express (lumo.syn.langue, GAPS); the hand lexer accepted these.
// GAP 3 stays open only for NFC, which these do not need.
await test("Lumo identifiers use Unicode code points (GAP 3)", () => {
  assert.doesNotThrow(() => parse("fn 값() = ()\n"));
  assert.doesNotThrow(() => parse("fn f𐐀() = ()\n"));
});

await test("Lumo skips nested block comments (GAP 2)", () => {
  assert.doesNotThrow(() => parse("fn f() = /* a /* b */ c */ ()\n"));
  assert.doesNotThrow(() => parse("fn f() = /** a * / b **/ x./* c */0\n"));
  assert.throws(() => parse("fn f() = () /* a /* b */\n"), /^LumoSyntaxError: 1:13: unterminated block comment$/u);
  assert.throws(() => parse("fn f() = /* a */ */ ()\n"), /LumoSyntaxError/u);
});

const lineSeparator = "\u{2028}";
const nextLine = "\u{85}";

await test("Pattern_White_Space beyond ASCII separates tokens (GAP 1)", () => {
  assert.doesNotThrow(() => parse(`fn f() =${lineSeparator}()\n`));
  assert.doesNotThrow(() => parse(`fn f() = ()${nextLine}`));
});

import assert from "node:assert/strict";
import { parse } from "#src/lumo/parse.ts";
import { test } from "node:test";

// The spec's lexical rules the Langue lexer cannot express yet (lumo.syn.langue, GAPS 1 and 3); the hand lexer accepted these.
const gap = { todo: "Langue lexer GAPS 1 and 3 (lumo.syn.langue)" };

await test("Lumo identifiers use Unicode code points (GAP 3)", gap, () => {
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

await test("Pattern_White_Space beyond ASCII separates tokens (GAP 1)", gap, () => {
  assert.doesNotThrow(() => parse(`fn f() =${lineSeparator}()\n`));
  assert.doesNotThrow(() => parse(`fn f() = ()${nextLine}`));
});

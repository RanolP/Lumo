import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "#src/parse.ts";

test("parse follows the LTIR declaration and escaped-tag notation", () => {
  const program = parse("type T = ``a`b``\nfn main(x: T): return T := return x");
  assert.equal(program.declarations.length, 2);
  const declaration = program.declarations[0];
  assert.equal(declaration?.kind, "typeDeclaration");
  if (declaration?.kind === "typeDeclaration") {assert.equal(declaration.body.kind === "tag" && declaration.body.value, "a`b");}
});

test("parse errors include line and column", () => {
  assert.throws(() => parse("fn main(: return () := return ()"), /1:9:/u);
});

test("LTIR parses de Bruijn level value names", () => {
  const program = parse("fn main(%0: String): return String := return %0");
  const declaration = program.declarations[0];
  assert.equal(declaration?.kind === "functionDeclaration" && declaration.parameters[0]?.name, "%0");
});

test("function declarations may omit empty type and effect sets", () => {
  const program = parse("fn main (): return () := return ()");
  const declaration = program.declarations[0];
  assert.equal(declaration?.kind, "functionDeclaration");
  if (declaration?.kind === "functionDeclaration") {
    assert.deepEqual(declaration.typeParameters, []);
    assert.deepEqual(declaration.effects, []);
  }
});

test("thunk types parse omitted and explicit effect sets", () => {
  const program = parse("cap Fail { `fail`: (String) -> return String }\ntype Plain = thunk return `A`\ntype Failing = thunk {Fail} return `A`");
  const [, plain, failing] = program.declarations;
  assert.equal(plain?.kind, "typeDeclaration");
  assert.equal(plain?.kind === "typeDeclaration" && plain.body.kind === "thunk" && plain.body.effects.length, 0);
  assert.equal(failing?.kind, "typeDeclaration");
  const effect = failing?.kind === "typeDeclaration" && failing.body.kind === "thunk" ? failing.body.effects[0] : undefined;
  assert.equal(effect?.kind === "capability" && effect.capability, "Fail");
});

test("handler expression cannot write a requirement or for clause", () => {
  assert.throws(() => parse("cap Exc { `raise`: (String) -> return String } fn main (): return String := with handler[String] {Exc} { Exc { `raise`: fn(e: String): return String := abort e } } in return `x`"));
  assert.throws(() => parse("cap Exc { `raise`: (String) -> return String } fn main (): return String := with handler[String] for Exc { Exc { `raise`: fn(e: String): return String := abort e } } in return `x`"));
});

test("value in computation slot is rejected by the parser", () => {
  assert.throws(() => parse("fn main (): return () := let x = () in return x"), /1:34: expected a computation for the let value, found a value; write 'return <value>'/u);
});
